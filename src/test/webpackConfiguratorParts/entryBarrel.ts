// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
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
import type {Compiler} from 'webpack'

import type {
    EntryBarrelConfiguration
} from '../../webpackConfiguratorParts/entryBarrel'

import {afterEach, beforeEach, describe, expect, test} from '@jest/globals'
import {testEach} from 'clientnode/test-helper'
import {mkdir, mkdtemp, readFile, rm, stat, writeFile} from 'fs/promises'
import {tmpdir} from 'os'
import {join} from 'path'

import {
    collapseMultiModuleEntries,
    createBarrelModuleRemovalPlugin,
    createBarrelSideEffectsRules,
    isJestTestRun
} from '../../webpackConfiguratorParts/entryBarrel'
// endregion
/**
 * Checks whether given file path exists.
 * @param filePath - File path to check.
 * @returns A promise resolving to a boolean indicating existence.
 */
const exists = async (filePath: string): Promise<boolean> => {
    try {
        await stat(filePath)
    } catch {
        return false
    }

    return true
}

describe('webpackConfiguratorParts/entryBarrel', (): void => {
    let context = ''
    beforeEach(async (): Promise<void> => {
        context = await mkdtemp(join(tmpdir(), 'weboptimizer-entry-barrel-'))
    })
    afterEach(async (): Promise<void> => {
        await rm(context, {force: true, recursive: true})
    })
    /**
     * Creates a minimal configuration with given entries.
     * @param normalized - Normalized entry injection.
     * @returns Created configuration.
     */
    const createConfiguration = (
        normalized: EntryBarrelConfiguration['injection']['entry'][
            'normalized'
        ]
    ): EntryBarrelConfiguration => ({
        encoding: 'utf-8',
        injection: {entry: {normalized}},
        path: {context}
    })

    testEach<typeof isJestTestRun>(
        'isJestTestRun',
        isJestTestRun,

        [true, ['node', 'weboptimizer', 'test']],
        [true, ['node', 'weboptimizer', 'test:coverage']],
        [true, ['node', 'weboptimizer', 'test:coverage:report']],
        [false, ['node', 'weboptimizer', 'test:browser']],
        [false, ['node', 'weboptimizer', 'build']],
        [false, ['node', 'weboptimizer']]
    )

    test('collapseMultiModuleEntries keeps entries outside jest', async (
    ): Promise<void> => {
        const normalized = {index: ['./a', './b'], test: ['./test']}

        expect(await collapseMultiModuleEntries(
            createConfiguration(normalized), false
        )).toStrictEqual({
            barrelledModuleFilePaths: [],
            generatedBarrelModuleFilePaths: [],
            normalizedEntryInjection: normalized
        })
    })
    test('collapseMultiModuleEntries generates barrels', async (
    ): Promise<void> => {
        const result = await collapseMultiModuleEntries(
            createConfiguration({
                index: ['./index'],
                'test-bundle': ['./a', 'b', '/absolute/c', 'loader!./d']
            }),
            true
        )
        const barrelFilePath = join(context, '.__testBundle__.barrel.mjs')

        expect(result).toStrictEqual({
            barrelledModuleFilePaths: [
                join(context, 'a'),
                join(context, 'b'),
                '/absolute/c',
                join(context, 'd')
            ],
            generatedBarrelModuleFilePaths: [barrelFilePath],
            normalizedEntryInjection: {
                index: ['./index'], 'test-bundle': [barrelFilePath]
            }
        })
        expect(await readFile(barrelFilePath, {encoding: 'utf-8'})).toBe(
            'export * from "./a"\n' +
            'export * from "./b"\n' +
            'export * from "/absolute/c"\n' +
            'export * from "./d"\n'
        )
    })
    test('createBarrelModuleRemovalPlugin', async (): Promise<void> => {
        const barrelFilePath = join(context, 'barrel.mjs')
        await writeFile(barrelFilePath, '')
        // NOTE: A non-empty directory can not be removed non-recursively.
        const notRemovablePath = join(context, 'directory')
        await mkdir(notRemovablePath)
        await writeFile(join(notRemovablePath, 'file'), '')

        const taps: Array<[string, () => Promise<void>]> = []
        createBarrelModuleRemovalPlugin([
            notRemovablePath, barrelFilePath, join(context, 'missing.mjs')
        ]).apply({hooks: {shutdown: {
            tapPromise: (name: string, callback: () => Promise<void>) => {
                taps.push([name, callback])
            }
        }}} as unknown as Compiler)

        expect(taps).toHaveLength(1)
        expect(taps[0][0]).toBe('WebOptimizerRemoveGeneratedBarrelModules')
        expect(await exists(barrelFilePath)).toBe(true)

        await taps[0][1]()

        expect(await exists(barrelFilePath)).toBe(false)
        expect(await exists(notRemovablePath)).toBe(true)
    })
    test('createBarrelSideEffectsRules', (): void => {
        expect(createBarrelSideEffectsRules({
            barrelledModuleFilePaths: [],
            generatedBarrelModuleFilePaths: []
        })).toStrictEqual([])
        expect(createBarrelSideEffectsRules({
            barrelledModuleFilePaths: ['/a', '/b'],
            generatedBarrelModuleFilePaths: ['/barrel.mjs']
        })).toStrictEqual([
            {include: ['/barrel.mjs', '/a', '/b'], sideEffects: true}
        ])
    })
})
