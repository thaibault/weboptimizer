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
import type {Loader, ResolvedConfiguration, RuleSet} from '../../type'
import type {LoaderHelper} from '../../webpackConfiguratorParts/loaderHelper'

import {afterAll, beforeAll, describe, expect, test} from '@jest/globals'
import {resolve} from 'path'

import {load} from '../../configurator'
import {
    createDataLoader, createFontLoaders, createImageLoader
} from '../../webpackConfiguratorParts/assetLoaders'
import {createLoaderHelper} from '../../webpackConfiguratorParts/loaderHelper'
import {
    createHTMLLoaders, createScriptLoader, createTemplateLoader
} from '../../webpackConfiguratorParts/loaders'
import {
    createPostcssPlugins, createStyleLoader, createStyleUse
} from '../../webpackConfiguratorParts/styleLoaders'
// endregion
/*
    NOTE: Compiled tests are running from "dist/test" but expect the sources
    to be located in the current working directory.
*/
const PREVIOUS_WORKING_DIRECTORY = process.cwd()
let configuration: ResolvedConfiguration
let helper: LoaderHelper
beforeAll(async (): Promise<void> => {
    process.chdir(resolve(import.meta.dirname, '../../../src'))
    configuration = await load()
    helper = createLoaderHelper(configuration, {} as Loader)
})
afterAll((): void => {
    process.chdir(PREVIOUS_WORKING_DIRECTORY)
})
/**
 * Determines the loader names of given rule set.
 * @param use - Rule set to determine loader names of.
 * @returns Loader names.
 */
const loaderNames = (use: RuleSet): Array<unknown> =>
    use.map((item: unknown): unknown => (item as {loader?: string}).loader)
/**
 * Determines the names of given postcss plugins.
 * @param plugins - Plugins to determine names of.
 * @returns Plugin names.
 */
const pluginNames = (plugins: Array<unknown>): Array<unknown> =>
    plugins.map((plugin: unknown): unknown =>
        (plugin as {postcssPlugin?: string}).postcssPlugin
    )

describe('webpackConfiguratorParts/loaders', (): void => {
    test('createTemplateLoader', async (): Promise<void> => {
        const loader = await createTemplateLoader(configuration, helper)
        const test = loader.test as RegExp

        expect(test.test('a.ejs')).toBe(true)
        expect(test.test('a.html.ejs')).toBe(false)
        expect(loader.include).toStrictEqual(helper.getIncludingPaths(
            configuration.path.source.asset.template
        ))
        expect(loaderNames(loader.use as RuleSet))
            .toContain(configuration.module.preprocessor.ejs.loader)
        expect(typeof (loader.exclude as (filePath: string) => boolean)(
            resolve(configuration.path.source.base, 'a.ejs')
        )).toBe('boolean')

        // NOTE: HTML templates are handled by the HTML loaders.
        for (const exclude of [null, 'false'])
            expect(((await createTemplateLoader(
                {
                    ...configuration,
                    module: {
                        ...configuration.module,
                        preprocessor: {
                            ...configuration.module.preprocessor,
                            ejs: {
                                ...configuration.module.preprocessor.ejs,
                                exclude
                            }
                        }
                    }
                },
                helper
            )).exclude as (filePath: string) => boolean)(
                configuration.files.defaultHTML.template.filePath
            )).toBe(true)
    })
    test('createScriptLoader', async (): Promise<void> => {
        const loader = await createScriptLoader(configuration, helper)
        const test = loader.test as RegExp

        for (const filePath of ['a.js', 'a.jsx', 'a.ts', 'a.tsx?query'])
            expect(test.test(filePath)).toBe(true)
        expect(test.test('a.css')).toBe(false)
        expect(loaderNames(loader.use as RuleSet))
            .toContain(configuration.module.preprocessor.javaScript.loader)
        expect((loader.exclude as (filePath: string) => boolean)(
            resolve(configuration.path.source.base, 'index.ts')
        )).toBe(false)
        expect((loader.exclude as (filePath: string) => boolean)(resolve(
            configuration.path.context, 'node_modules/a/index.js'
        ))).toBe(true)
    })
    test('createHTMLLoaders', async (): Promise<void> => {
        const loaders = await createHTMLLoaders(configuration, helper)
        const mainTest = loaders.main.test
        const templatePath = configuration.files.defaultHTML.template.filePath

        expect(mainTest.test(templatePath)).toBe(true)
        expect(mainTest.test(`${templatePath}?a=b`)).toBe(true)
        expect(mainTest.test(`${templatePath}.other`)).toBe(false)

        for (const compileSteps of [1, 2]) {
            const ejsLoader = (await createHTMLLoaders(
                {
                    ...configuration,
                    module: {
                        ...configuration.module,
                        preprocessor: {
                            ...configuration.module.preprocessor,
                            html: {
                                ...configuration.module.preprocessor.html,
                                options: {compileSteps}
                            }
                        }
                    }
                },
                helper
            )).ejs as unknown as Record<string, unknown>

            expect(ejsLoader.type === 'asset/source')
                .toBe(compileSteps % 2 === 0)
        }
    })
    test('createStyleUse', async (): Promise<void> => {
        expect(loaderNames(await createStyleUse(configuration, helper)))
            .toStrictEqual([
                configuration.module.style.loader,
                configuration.module.cascadingStyleSheet.loader,
                configuration.module.preprocessor.cascadingStyleSheet.loader
            ])

        expect(loaderNames(await createStyleUse(
            {
                ...configuration,
                module: {
                    ...configuration.module,
                    preprocessor: {
                        ...configuration.module.preprocessor,
                        cascadingStyleSheet: {
                            ...configuration.module.preprocessor
                                .cascadingStyleSheet,
                            loader: ''
                        }
                    }
                }
            },
            helper
        ))).toStrictEqual([
            configuration.module.style.loader,
            configuration.module.cascadingStyleSheet.loader
        ])
    })
    test('createPostcssPlugins', async (): Promise<void> => {
        const names = pluginNames(
            await createPostcssPlugins(configuration, helper)
        )

        for (const name of [
            'postcss-import',
            'postcss-fontpath',
            'postcss-url',
            'postcss-sprites'
        ])
            expect(names).toContain(name)

        expect(await createPostcssPlugins(
            {
                ...configuration,
                module: {
                    ...configuration.module,
                    optimizer: {
                        ...configuration.module.optimizer, cssnano: null
                    }
                }
            } as unknown as ResolvedConfiguration,
            helper
        )).toHaveLength(names.length - 1)
    })
    test('createStyleLoader', (): void => {
        const use: RuleSet = []
        const loader = createStyleLoader(configuration, helper, use)
        const include = loader.include as (filePath: string) => boolean
        const exclude = loader.exclude as (filePath: string) => boolean
        const test = loader.test as RegExp

        expect(loader.use).toBe(use)
        expect(test.test('a.css')).toBe(true)
        expect(test.test('a.scss?query')).toBe(true)
        expect(test.test('a.sass')).toBe(false)
        expect(include(resolve(
            configuration.path.source.asset.cascadingStyleSheet, 'a.css'
        ))).toBe(true)
        expect(include('/not/included/a.css')).toBe(false)
        expect(exclude(resolve(
            configuration.path.context, 'node_modules/a/index.css'
        ))).toBe(true)

        const configuredLoader = createStyleLoader(
            {
                ...configuration,
                module: {
                    ...configuration.module,
                    cascadingStyleSheet: {
                        ...configuration.module.cascadingStyleSheet,
                        exclude: 'type === "style"',
                        include: 'filePath.endsWith(".included.css")'
                    }
                }
            },
            helper,
            use
        )
        expect((configuredLoader.include as (filePath: string) => boolean)(
            '/a.included.css'
        )).toBe(true)
        expect((configuredLoader.include as (filePath: string) => boolean)(
            resolve(
                configuration.path.source.asset.cascadingStyleSheet, 'a.css'
            )
        )).toBe(false)
        expect((configuredLoader.exclude as (filePath: string) => boolean)(
            '/a.css'
        )).toBe(true)
    })
    test('createFontLoaders', async (): Promise<void> => {
        const loaders = await createFontLoaders(configuration, helper)

        for (const [type, filePath] of [
            ['eot', 'a.eot'],
            ['svg', 'a.svg?query'],
            ['ttf', 'a.ttf'],
            ['woff', 'a.woff2']
        ] as const) {
            const loader = loaders[type]

            expect((loader.test as RegExp).test(filePath)).toBe(true)
            expect((loader.test as RegExp).test('a.css')).toBe(false)
            expect(loader.type).toBe('asset/resource')
            expect(typeof (loader.exclude as (filePath: string) => boolean)(
                resolve(configuration.path.source.asset.font, filePath)
            )).toBe('boolean')
        }
    })
    test('createImageLoader', async (): Promise<void> => {
        const loader = await createImageLoader(configuration, helper)

        for (const filePath of ['a.gif', 'a.ico', 'a.jpg', 'a.png', 'a.svg'])
            expect((loader.test as RegExp).test(filePath)).toBe(true)
        expect((loader.test as RegExp).test('a.css')).toBe(false)
        expect((loader.exclude as (filePath: string) => boolean)(
            resolve(configuration.path.source.asset.image, 'a.png')
        )).toBeFalsy()
        const dependencyLoader = await createImageLoader(
            {
                ...configuration,
                module: {
                    ...configuration.module,
                    optimizer: {
                        ...configuration.module.optimizer,
                        image: {
                            ...configuration.module.optimizer.image,
                            exclude: null
                        }
                    }
                }
            },
            helper
        )
        expect((dependencyLoader.exclude as (filePath: string) => boolean)(
            resolve(configuration.path.context, 'node_modules/a/a.png')
        )).toBe(true)
    })
    test('createDataLoader', async (): Promise<void> => {
        const loader = await createDataLoader(configuration, helper)

        expect((loader.test as RegExp).test('a.any')).toBe(true)
        expect(typeof (loader.exclude as (filePath: string) => boolean)(
            resolve(configuration.path.source.asset.data, 'a.json')
        )).toBe('boolean')
    })
})
