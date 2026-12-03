// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/entryBarrel */
'use strict'
/* !
    region header
    Copyright Torben Sickert (info["~at~"]tsickert.com) 16.12.2012

    License
    -------

    This library written by Torben Sickert stands under a creative commons
    naming 4.0 international license.
    See https://creativecommons.org/licenses/by/4.0/deed.de
    endregion
*/
// region imports
import type {Mapping} from 'clientnode'
import type {Compiler, RuleSetRule, WebpackPluginInstance} from 'webpack'

import type {ResolvedConfiguration} from '../type'

import {convertToValidVariableName, represent} from 'clientnode'
import {rm, writeFile} from 'fs/promises'
import {resolve} from 'path'

import {stripLoader} from '../helper'
import {log} from './log'
// endregion
/*
    NOTE: Webpack awaits a single (async) entry module before completing the
    startup evaluation but does NOT await async modules that are referenced as
    part of an array ("multi-main") entry chunk. As a consequence any
    top-level "await" (async module) reachable from such an entry - and every
    side effect depending on it, like jest's synchronous "describe" / "test"
    registration - would run only after the synchronous startup phase already
    finished (leading for example to "Cannot nest a describe inside a test").

    To keep evaluation deterministic we collapse every chunk which bundles
    more than one module into a single generated barrel module which webpack
    treats (and, when async, awaits) as a whole. Re-exporting via "export *"
    preserves the (named) exports of all bundled modules while guaranteeing
    each one is evaluated in the given order.

    NOTE: The barrel and every module it bundles are additionally forced to
    "sideEffects: true" (see "createBarrelSideEffectsRules"). Otherwise a
    consuming package declaring "sideEffects": false (e.g. a test bundle whose
    exports are never imported) would have its bundled modules tree-shaken away
    completely - resulting for example in a test bundle without any registered
    test.

    NOTE: This applies to every command which runs the test bundle through
    jest (with or without coverage instrumentation) - otherwise for example
    "test:coverage" fails with "Cannot add a test after tests have started
    running".
*/
export const JEST_TEST_COMMANDS = [
    'test', 'test:coverage', 'test:coverage:report'
]
/**
 * Configuration properties needed to collapse entry chunks.
 */
export type EntryBarrelConfiguration =
    Pick<ResolvedConfiguration, 'encoding'> &
    {
        injection: {
            entry: Pick<
                ResolvedConfiguration['injection']['entry'], 'normalized'
            >
        }
        path: Pick<ResolvedConfiguration['path'], 'context'>
    }
/**
 * Result of collapsing entry chunks.
 * @property barrelledModuleFilePaths - Absolute paths of all modules bundled
 * by a generated barrel.
 * @property generatedBarrelModuleFilePaths - Absolute paths of all generated
 * barrel modules.
 * @property normalizedEntryInjection - Entry injection to give to webpack.
 */
export interface EntryBarrelResult {
    barrelledModuleFilePaths: Array<string>
    generatedBarrelModuleFilePaths: Array<string>
    normalizedEntryInjection: Mapping<Array<string>>
}
/**
 * Determines whether given command line arguments describe a command running
 * the test bundle through jest.
 * @param commandLineArguments - Given command line arguments.
 * @returns A boolean indicating whether jest runs the test bundle.
 */
export const isJestTestRun = (commandLineArguments: Array<string>): boolean =>
    JEST_TEST_COMMANDS.includes(commandLineArguments[2])
/**
 * Collapses every multi-module entry chunk into a generated barrel module
 * when running through jest. Other chunks are taken as they are.
 * @param configuration - Configuration to take entries and paths from.
 * @param jestTestRun - Indicates whether jest runs the test bundle.
 * @returns A promise resolving to the normalized entry injection and the
 * file paths needed to configure and clean up generated barrels.
 */
export const collapseMultiModuleEntries = async (
    configuration: EntryBarrelConfiguration, jestTestRun: boolean
): Promise<EntryBarrelResult> => {
    const generatedBarrelModuleFilePaths: Array<string> = []
    const barrelledModuleFilePaths: Array<string> = []
    const normalizedEntryInjection: Mapping<Array<string>> = {}
    for (const [chunkName, moduleIDs] of Object.entries(
        configuration.injection.entry.normalized
    ))
        if (
            jestTestRun &&
            Array.isArray(moduleIDs) &&
            moduleIDs.length > 1
        ) {
            const barrelModuleFilePath: string = resolve(
                configuration.path.context,
                `.__${convertToValidVariableName(chunkName)}__.barrel.mjs`
            )

            await writeFile(
                barrelModuleFilePath,
                moduleIDs
                    .map((moduleID: string): string => {
                        const specifier: string = stripLoader(moduleID)
                        const relativeOrAbsoluteSpecifier: string =
                            specifier.startsWith('.') ||
                            specifier.startsWith('/') ?
                                specifier :
                                `./${specifier}`

                        barrelledModuleFilePaths.push(resolve(
                            configuration.path.context,
                            relativeOrAbsoluteSpecifier
                        ))

                        return `export * from ${
                            JSON.stringify(relativeOrAbsoluteSpecifier)
                        }`
                    })
                    .join('\n') + '\n',
                {encoding: configuration.encoding}
            )

            generatedBarrelModuleFilePaths.push(barrelModuleFilePath)
            normalizedEntryInjection[chunkName] = [barrelModuleFilePath]
        } else
            normalizedEntryInjection[chunkName] = moduleIDs

    return {
        barrelledModuleFilePaths,
        generatedBarrelModuleFilePaths,
        normalizedEntryInjection
    }
}
/**
 * Creates a plugin removing all generated barrel entry modules when the
 * compiler shuts down. Failures are logged only.
 * @param generatedBarrelModuleFilePaths - Barrel modules to remove.
 * @returns Created plugin.
 */
export const createBarrelModuleRemovalPlugin = (
    generatedBarrelModuleFilePaths: Array<string>
): WebpackPluginInstance => ({apply: (compiler: Compiler): void => {
    /**
     * Removes all generated barrel entry modules. Failures are logged
     * only.
     * @returns A promise resolving when all files have been processed.
     */
    const removeGeneratedBarrelModules = async (): Promise<void> => {
        for (const filePath of generatedBarrelModuleFilePaths)
            try {
                await rm(filePath, {force: true})
            } catch (error) {
                void log.debug(
                    'Removing generated barrel entry module ' +
                    `"${filePath}" failed:`,
                    represent(error)
                )
            }
    }

    /*
        NOTE: "shutdown" is an "AsyncSeriesHook" fired (and awaited) by
        "compiler.close()" for both one-shot builds and watch-mode
        teardown, so "tapPromise" guarantees the (async) removal finishes
        before the process exits. "watchClose" would be a "SyncHook" which
        cannot await a promise-based cleanup, hence it is not used here.
    */
    compiler.hooks.shutdown.tapPromise(
        'WebOptimizerRemoveGeneratedBarrelModules',
        removeGeneratedBarrelModules
    )
}})
/**
 * Creates module rules forcing the generated barrel entry modules and every
 * module they bundle to be treated as side-effectful so a consuming package
 * setting "sideEffects" to false does not get them tree-shaken away (which
 * would empty for example a test bundle).
 * @param result - Result of collapsing entry chunks.
 * @returns Created module rules (empty if no barrel was generated).
 */
export const createBarrelSideEffectsRules = (
    result: Omit<EntryBarrelResult, 'normalizedEntryInjection'>
): Array<RuleSetRule> =>
    result.generatedBarrelModuleFilePaths.length ?
        [{
            include: result.generatedBarrelModuleFilePaths.concat(
                result.barrelledModuleFilePaths
            ),
            sideEffects: true
        }] :
        []
