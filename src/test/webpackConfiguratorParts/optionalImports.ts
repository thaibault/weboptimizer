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
import type {Transformer as PostcssTransformer} from 'postcss'

import {afterAll, beforeAll, describe, expect, test} from '@jest/globals'
import {mkdtemp, rm, writeFile} from 'fs/promises'
import {tmpdir} from 'os'
import {join} from 'path'

import {
    deferTransformer,
    loadPlugins,
    normalizeCSSnanoOptions,
    PLUGIN_NAME_RESOURCE_MAPPING,
    postcssCSSnano,
    postcssFontpath,
    postcssImport,
    postcssSprites,
    postcssURL,
    updateRule
} from '../../webpackConfiguratorParts/optionalImports'
// endregion
describe('webpackConfiguratorParts/optionalImports', (): void => {
    let directory = ''
    beforeAll(async (): Promise<void> => {
        directory =
            await mkdtemp(join(tmpdir(), 'weboptimizer-optional-imports-'))
    })
    afterAll(async (): Promise<void> => {
        await rm(directory, {force: true, recursive: true})
    })

    test('available postcss plugins', (): void => {
        for (const plugin of [
            postcssCSSnano,
            postcssFontpath,
            postcssImport,
            postcssSprites,
            postcssURL,
            updateRule
        ])
            expect(typeof plugin).toBe('function')
    })
    test('deferTransformer', (): void => {
        const calls: Array<Array<unknown>> = []
        const transformer = ((...parameters: Array<unknown>): void => {
            calls.push(parameters)
        }) as unknown as PostcssTransformer
        transformer.postcssPlugin = 'test'

        const deferred = deferTransformer(transformer) as unknown as {
            OnceExit: (root: unknown, helper: {result: unknown}) => void
            postcssPlugin: string
        }

        expect(deferred.postcssPlugin).toBe('test')
        expect(calls).toHaveLength(0)

        deferred.OnceExit('root', {result: 'result'})

        expect(calls).toStrictEqual([['root', 'result']])
    })
    test('normalizeCSSnanoOptions', async (): Promise<void> => {
        const options = {preset: ['default', {}]}
        expect(await normalizeCSSnanoOptions(options)).toBe(options)

        const normalized = await normalizeCSSnanoOptions(
            {preset: 'default', other: true}
        )
        expect(typeof normalized.preset).toBe('function')
        expect(normalized.other).toBe(true)

        await expect(normalizeCSSnanoOptions({preset: 'not-existing'}))
            .rejects.toThrow('Unknown cssnano preset "not-existing" given.')
    })
    test('loadPlugins', async (): Promise<void> => {
        const namedOnlyFilePath = join(directory, 'named.mjs')
        await writeFile(namedOnlyFilePath, 'export const named = true\n')

        const plugins = await loadPlugins({
            Missing: 'not-existing-weboptimizer-plugin',
            NamedOnly: namedOnlyFilePath,
            Path: 'path'
        })

        expect(Object.keys(plugins).sort()).toStrictEqual(['NamedOnly', 'Path'])
        expect(plugins.NamedOnly).toHaveProperty('named', true)
        expect(typeof (plugins.Path as unknown as {join: unknown}).join)
            .toBe('function')
    })
    test('loadPlugins default mapping', async (): Promise<void> => {
        const plugins = await loadPlugins()

        expect(Object.keys(plugins).sort())
            .toStrictEqual(Object.keys(PLUGIN_NAME_RESOURCE_MAPPING).sort())
    })
})
