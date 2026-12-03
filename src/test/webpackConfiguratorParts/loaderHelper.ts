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
import type {Mapping} from 'clientnode'

import type {Loader, ResolvedConfiguration} from '../../type'

import {afterAll, beforeAll, describe, expect, test} from '@jest/globals'
import {relative, resolve} from 'path'

import {load} from '../../configurator'
import {
    applyCoverageInstrumentation, createLoaderHelper
} from '../../webpackConfiguratorParts/loaderHelper'
// endregion
/*
    NOTE: Compiled tests are running from "dist/test" but expect the sources
    to be located in the current working directory.
*/
const PREVIOUS_WORKING_DIRECTORY = process.cwd()
let configuration: ResolvedConfiguration
beforeAll(async (): Promise<void> => {
    process.chdir(resolve(import.meta.dirname, '../../../src'))
    configuration = await load()
})
afterAll((): void => {
    process.chdir(PREVIOUS_WORKING_DIRECTORY)
})
/**
 * Creates a configuration copy with given command and javaScript
 * preprocessor options.
 * @param command - Command to set.
 * @param options - Preprocessor options to set.
 * @returns Created configuration.
 */
const createConfiguration = (
    command: string, options?: Mapping<unknown>
): ResolvedConfiguration => ({
    ...configuration,
    givenCommandLineArguments: ['node', 'weboptimizer', command],
    module: {
        ...configuration.module,
        preprocessor: {
            ...configuration.module.preprocessor,
            javaScript: {
                ...configuration.module.preprocessor.javaScript, options
            }
        }
    }
})

describe('webpackConfiguratorParts/loaderHelper', (): void => {
    test('applyCoverageInstrumentation skips other commands', (): void => {
        const givenConfiguration = createConfiguration('build')

        expect(applyCoverageInstrumentation(givenConfiguration)).toBe(false)
        expect(givenConfiguration.module.preprocessor.javaScript.options)
            .toBeUndefined()
    })
    test('applyCoverageInstrumentation', (): void => {
        for (const command of ['test:coverage', 'test:coverage:report']) {
            const givenConfiguration =
                createConfiguration(command, {plugins: ['other']})

            expect(applyCoverageInstrumentation(givenConfiguration))
                .toBe(true)

            const plugins = givenConfiguration.module.preprocessor.javaScript
                .options?.plugins as Array<unknown>
            expect(plugins).toHaveLength(2)
            expect(plugins[1]).toBe('other')

            const [name, options] = plugins[0] as [
                string, {cwd: string, exclude: Array<string>, include: unknown}
            ]
            expect(name).toBe('babel-plugin-istanbul')
            expect(options.cwd).toBe(configuration.path.context)
            expect(options.exclude).toContain('**/node_modules/**')
            const sourcePath = relative(
                configuration.path.context, configuration.path.source.base
            )
            expect(options.include)
                .toStrictEqual([sourcePath ? `${sourcePath}/**` : '**'])
        }

        const givenConfiguration = createConfiguration('test:coverage')
        applyCoverageInstrumentation(givenConfiguration)
        expect(givenConfiguration.module.preprocessor.javaScript.options)
            .toStrictEqual({plugins: [expect.any(Array)]})
    })
    test('isFilePathInDependencies', (): void => {
        const {isFilePathInDependencies} =
            createLoaderHelper(configuration, {} as Loader)

        expect(isFilePathInDependencies(resolve(
            configuration.path.context, 'node_modules/clientnode/index.js'
        ))).toBe(true)
        expect(isFilePathInDependencies(
            'loader!' +
            resolve(configuration.path.context, 'node_modules/a/index.js')
        )).toBe(true)
        expect(isFilePathInDependencies(
            resolve(configuration.path.source.base, 'index.ts')
        )).toBe(false)
    })
    test('evaluateOrThrowError', (): void => {
        const loader = {name: 'loader'} as unknown as Loader
        const {evaluateOrThrowError, scope} =
            createLoaderHelper(configuration, loader)

        expect(scope.loader).toBe(loader)
        expect(scope.configuration).toBe(configuration)
        expect(evaluateOrThrowError(5)).toBe(5)
        expect(evaluateOrThrowError('1 + 1')).toBe(2)
        expect(evaluateOrThrowError('filePath'))
            .toBe(configuration.path.context)
        expect(evaluateOrThrowError(
            'loader.name + filePath + type', {filePath: '/a', type: 'b'}
        )).toBe('loader/ab')
        expect(evaluateOrThrowError('isFilePathInDependencies("/a")'))
            .toBe(false)
        expect((): void => {
            evaluateOrThrowError('notExisting')
        }).toThrow()
    })
    test('createEvaluateMapper', async (): Promise<void> => {
        const {createEvaluateMapper} =
            createLoaderHelper(configuration, {} as Loader)

        expect(['type', 3].map(createEvaluateMapper('script')))
            .toStrictEqual(['script', 3])
        expect(await createEvaluateMapper<Promise<string>>('style', true)(
            'type'
        )).toBe('style')
    })
    test('evaluateAdditionalLoaderConfiguration', (): void => {
        const {evaluateAdditionalLoaderConfiguration} =
            createLoaderHelper(configuration, {} as Loader)

        const result = evaluateAdditionalLoaderConfiguration({
            exclude: 'filePath.endsWith(".excluded.js")',
            include: false,
            test: '"\\\\.js$"',
            use: '[{loader: "a"}]'
        })

        expect((result.exclude as (filePath: string) => boolean)(
            '/a.excluded.js'
        )).toBe(true)
        expect((result.exclude as (filePath: string) => boolean)('/a.js'))
            .toBe(false)
        expect(result.include).toBe(configuration.path.source.base)
        expect(result.test).toStrictEqual(/\.js$/)
        expect(result.use).toStrictEqual([{loader: 'a'}])

        expect(evaluateAdditionalLoaderConfiguration({
            exclude: false,
            include: '"/include"',
            test: '".+"',
            use: {loader: 'b'}
        })).toMatchObject({
            include: '/include', test: /.+/, use: {loader: 'b'}
        })
    })
    test('getIncludingPaths', (): void => {
        const {getIncludingPaths} =
            createLoaderHelper(configuration, {} as Loader)
        const paths = getIncludingPaths('/given/path')

        expect(paths[0]).toBe('/given/path')
        for (const path of configuration.module.locations.directoryPaths)
            expect(paths).toContain(resolve(path))
    })
    test('postCSSResolver', (): void => {
        const {postCSSResolver} = createLoaderHelper(
            {
                ...configuration,
                module: {
                    ...configuration.module,
                    aliases: {'aliased-style$': '/target/style.css'}
                }
            },
            {} as Loader
        )

        expect(postCSSResolver('aliased-style', configuration.path.context))
            .toBe('/target/style.css')
        expect(postCSSResolver(
            'not-existing-style-package', configuration.path.context
        )).toBe('not-existing-style-package')
    })
})
