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
import type {Compiler, WebpackPluginInstance} from 'webpack'

import type {ResolvedConfiguration, WebpackPlugins} from '../../type'

import {afterAll, beforeAll, describe, expect, test} from '@jest/globals'
import {mkdtemp, rm, writeFile} from 'fs/promises'
import {tmpdir} from 'os'
import {join, resolve} from 'path'
import webpack from 'webpack'

import {load} from '../../configurator'
import HTMLTransformation from '../../plugins/HTMLTransformation'
import InPlaceAssetsIntoHTML from '../../plugins/InPlaceAssetsIntoHTML'
import RemoveStyleOnlyScripts from '../../plugins/RemoveStyleOnlyScripts'
import {loadPlugins} from '../../webpackConfiguratorParts/optionalImports'
import {
    createBuildEnvironmentPlugins,
    createContextReplacementPlugins,
    createFaviconPlugins,
    createHTMLPlugins,
    createHTMLTransformationPlugins,
    createIgnorePlugins,
    createInPlaceAssetsPlugins,
    createModulePatternPlugins,
    createModuleReplacementPlugins,
    createOfflinePlugins,
    createStyleExtractionPlugins
} from '../../webpackConfiguratorParts/plugins'
// endregion
/*
    NOTE: Compiled tests are running from "dist/test" but expect the sources
    to be located in the current working directory.
*/
const PREVIOUS_WORKING_DIRECTORY = process.cwd()
let configuration: ResolvedConfiguration
let plugins: WebpackPlugins
let directory = ''
beforeAll(async (): Promise<void> => {
    process.chdir(resolve(import.meta.dirname, '../../../src'))
    configuration = await load()
    plugins = await loadPlugins()
    directory = await mkdtemp(join(tmpdir(), 'weboptimizer-plugins-'))
})
afterAll(async (): Promise<void> => {
    process.chdir(PREVIOUS_WORKING_DIRECTORY)
    await rm(directory, {force: true, recursive: true})
})
/**
 * Determines the class names of given plugin instances.
 * @param instances - Plugin instances to determine class names of.
 * @returns Class names.
 */
const names = (instances: Array<WebpackPluginInstance>): Array<string> =>
    instances.map((instance: WebpackPluginInstance): string =>
        instance.constructor.name
    )

describe('webpackConfiguratorParts/plugins', (): void => {
    test('createIgnorePlugins', (): void => {
        const pattern = {contextRegExp: 'b', resourceRegExp: '^a$'}
        const instances = createIgnorePlugins({
            ...configuration,
            injection: {...configuration.injection, ignorePattern: [pattern]}
        })

        expect(instances).toHaveLength(1)
        expect(instances[0]).toBeInstanceOf(webpack.IgnorePlugin)
        expect(pattern).toStrictEqual(
            {contextRegExp: /b/, resourceRegExp: /^a$/}
        )
        expect(createIgnorePlugins(configuration))
            .toHaveLength([configuration.injection.ignorePattern].flat().length)
    })
    test('createModuleReplacementPlugins', (): void => {
        const instances = createModuleReplacementPlugins({
            ...configuration,
            module: {
                ...configuration.module,
                replacements: {
                    ...configuration.module.replacements,
                    normal: {'^a(.*)$': 'b$1'} as unknown as
                        ResolvedConfiguration['module']['replacements'][
                            'normal'
                        ]
                }
            }
        }) as unknown as Array<{
            constructor: {name: string}
            newResource: (resource: {request: string}) => void
        }>

        expect(names(instances as unknown as Array<WebpackPluginInstance>))
            .toStrictEqual(['NormalModuleReplacementPlugin'])

        const resource = {request: 'ac'}
        instances[0].newResource(resource)
        expect(resource.request).toBe('bc')
    })
    test('createHTMLPlugins', async (): Promise<void> => {
        const template = join(directory, 'index.html')
        await writeFile(template, '<html></html>')
        const htmlConfiguration = {
            ...configuration,
            files: {
                ...configuration.files,
                html: [
                    {
                        filename: 'index.html',
                        template: {filePath: template, request: template}
                    },
                    {
                        filename: 'missing.html',
                        template: {
                            filePath: join(directory, 'missing.html'),
                            request: 'missing.html'
                        }
                    }
                ]
            }
        } as unknown as ResolvedConfiguration

        expect(names(createHTMLPlugins(htmlConfiguration, plugins)))
            .toStrictEqual(['HtmlWebpackPlugin'])
        expect(createHTMLPlugins(htmlConfiguration, {})).toStrictEqual([])
    })
    test('createFaviconPlugins', async (): Promise<void> => {
        const logo = join(directory, 'favicon.png')
        await writeFile(logo, '')
        const faviconConfiguration = {
            ...configuration, favicon: {...configuration.favicon, logo}
        }

        expect(createFaviconPlugins(faviconConfiguration, plugins, false))
            .toStrictEqual([])
        expect(names(createFaviconPlugins(faviconConfiguration, plugins, true)))
            .toStrictEqual(['FaviconsWebpackPlugin'])
        expect(createFaviconPlugins(faviconConfiguration, {}, true))
            .toStrictEqual([])
        expect(createFaviconPlugins(
            {
                ...configuration,
                favicon: {
                    ...configuration.favicon,
                    logo: join(directory, 'missing.png')
                }
            },
            plugins,
            true
        )).toStrictEqual([])
    })
    test('createOfflinePlugins', (): void => {
        const offlineConfiguration = {
            ...configuration,
            givenCommandLineArguments: ['node', 'weboptimizer', 'build'],
            offline: {
                common: {},
                generateServiceWorker: {},
                injectionManifest: {swSrc: 'service-worker.js'},
                use: ['generateServiceWorker', 'injectionManifest']
            }
        } as unknown as ResolvedConfiguration

        expect(createOfflinePlugins(configuration, plugins, true))
            .toStrictEqual([])
        expect(createOfflinePlugins(offlineConfiguration, plugins, false))
            .toStrictEqual([])
        expect(names(createOfflinePlugins(
            offlineConfiguration, plugins, true
        ))).toStrictEqual(['InjectManifest', 'GenerateSW'])
        expect(offlineConfiguration.offline?.common.excludeChunks)
            .toStrictEqual([
                expect.stringMatching(/head\.css\?md5=\*$/),
                expect.stringMatching(/head\.js\?md5=\*$/)
            ])
    })
    test('createBuildEnvironmentPlugins', (): void => {
        expect(names(createBuildEnvironmentPlugins(configuration)))
            .toStrictEqual(['DefinePlugin'])
        expect(names(createBuildEnvironmentPlugins({
            ...configuration,
            module: {...configuration.module, provide: {a: 'b'}}
        }))).toStrictEqual(['DefinePlugin', 'ProvidePlugin'])
    })
    test('createModulePatternPlugins', (): void => {
        const instances = createModulePatternPlugins({
            ...configuration,
            assetPattern: {
                javaScript: {
                    excludeFilePathRegularExpression: 'excluded\\.js$',
                    includeFilePathRegularExpression: '^.*$',
                    pattern: '/* $ */{1}'
                }
            }
        })
        expect(instances).toHaveLength(1)

        const assets: Record<string, {source: () => Buffer | string}> = {
            'excluded.js': {source: (): string => 'excluded'},
            'image.png': {source: (): string => 'image'},
            'index.js?md5=1': {source: (): string => 'index$1'},
            'other.js': {source: (): Buffer => Buffer.from('other')}
        }
        const compilation = {assets: {...assets}, hooks: {processAssets: {
            tap: (_options: unknown, callback: (
                assets: Record<string, {source: () => Buffer | string}>
            ) => void): void => {
                callback(assets)
            }
        }}}
        instances[0].apply({hooks: {compilation: {
            tap: (_name: string, callback: (compilation: unknown) => void) => {
                callback(compilation)
            }
        }}} as unknown as Compiler)

        expect(Object.keys(compilation.assets).sort())
            .toStrictEqual(Object.keys(assets).sort())
        expect(
            (compilation.assets['index.js?md5=1'].source() as string)
        ).toBe('/* $ */index$1')
        expect(compilation.assets['excluded.js']).toBe(assets['excluded.js'])
        expect(compilation.assets['image.png']).toBe(assets['image.png'])
        expect(compilation.assets['other.js']).toBe(assets['other.js'])
    })
    test('createInPlaceAssetsPlugins', (): void => {
        const noInPlaceConfiguration = {
            ...configuration,
            inPlace: {
                ...configuration.inPlace,
                cascadingStyleSheet: null,
                javaScript: null
            }
        }
        const buildConfiguration = {
            ...configuration,
            givenCommandLineArguments: ['node', 'weboptimizer', 'build']
        }

        expect(createInPlaceAssetsPlugins(
            noInPlaceConfiguration, plugins, true
        )).toStrictEqual([])

        const instances =
            createInPlaceAssetsPlugins(buildConfiguration, plugins, true)
        expect(instances).toHaveLength(1)
        expect(instances[0]).toBeInstanceOf(InPlaceAssetsIntoHTML)

        // NOTE: In-placing needs a generated HTML file in any case.
        for (const javaScriptOnlyConfiguration of [
            {
                ...buildConfiguration,
                inPlace: {
                    ...buildConfiguration.inPlace, cascadingStyleSheet: null
                }
            },
            buildConfiguration
        ]) {
            expect(createInPlaceAssetsPlugins(
                javaScriptOnlyConfiguration, plugins, false
            )).toStrictEqual([])
            expect(createInPlaceAssetsPlugins(
                javaScriptOnlyConfiguration, {}, true
            )).toStrictEqual([])
            expect(createInPlaceAssetsPlugins(
                {
                    ...javaScriptOnlyConfiguration,
                    givenCommandLineArguments: ['node', 'weboptimizer', 'serve']
                },
                plugins,
                true
            )).toStrictEqual([])
        }
    })
    test('createStyleExtractionPlugins', (): void => {
        /**
         * Determines a style sheet output path.
         * @returns Output path.
         */
        const outputPath = (): string => 'style.css'

        expect(createStyleExtractionPlugins(
            {
                ...configuration,
                files: {
                    ...configuration.files,
                    compose: {
                        ...configuration.files.compose,
                        cascadingStyleSheet: ''
                    }
                }
            },
            plugins
        )).toStrictEqual([])

        for (const cascadingStyleSheet of [
            resolve(configuration.path.target.base, 'index.css'),
            outputPath
        ]) {
            const instances = createStyleExtractionPlugins(
                {
                    ...configuration,
                    files: {
                        ...configuration.files,
                        compose: {
                            ...configuration.files.compose,
                            cascadingStyleSheet
                        }
                    }
                },
                plugins
            )

            expect(instances).toHaveLength(2)
            expect(instances[1]).toBeInstanceOf(RemoveStyleOnlyScripts)
            expect(
                (instances[0] as unknown as {options: {filename: unknown}})
                    .options.filename
            ).toBe(
                typeof cascadingStyleSheet === 'string' ?
                    'index.css' :
                    outputPath
            )
        }

        expect(createStyleExtractionPlugins(
            {
                ...configuration,
                files: {
                    ...configuration.files,
                    compose: {
                        ...configuration.files.compose,
                        cascadingStyleSheet: 'index.css'
                    }
                }
            },
            {}
        )).toStrictEqual([])
    })
    test('createHTMLTransformationPlugins', (): void => {
        expect(createHTMLTransformationPlugins(configuration, plugins, false))
            .toStrictEqual([])
        expect(createHTMLTransformationPlugins(configuration, {}, true))
            .toStrictEqual([])

        const instances =
            createHTMLTransformationPlugins(configuration, plugins, true)
        expect(instances).toHaveLength(1)
        expect(instances[0]).toBeInstanceOf(HTMLTransformation)
    })
    test('createContextReplacementPlugins', (): void => {
        /**
         * Creates a configuration with given context replacements.
         * @param context - Context replacements to configure.
         * @returns Created configuration.
         */
        const createConfiguration = (
            context: Array<[string, string]>
        ): ResolvedConfiguration => ({
            ...configuration,
            module: {
                ...configuration.module,
                replacements: {...configuration.module.replacements, context}
            }
        })

        expect(createContextReplacementPlugins(configuration, import.meta))
            .toStrictEqual([])

        const instances = createContextReplacementPlugins(
            createConfiguration([[
                'new RegExp(\'locale$\')',
                'metaImport.dirname + configuration.name'
            ]]),
            import.meta
        )
        expect(names(instances)).toStrictEqual(['ContextReplacementPlugin'])

        const instance = instances[0] as unknown as {
            newContentResource: string
            resourceRegExp: RegExp
        }
        expect(instance.resourceRegExp).toStrictEqual(/locale$/)
        expect(instance.newContentResource)
            .toBe(import.meta.dirname + configuration.name)

        expect((): void => {
            createContextReplacementPlugins(
                createConfiguration([['not existing', '']]), import.meta
            )
        }).toThrow('Error occurred during processing given context')
    })
})
