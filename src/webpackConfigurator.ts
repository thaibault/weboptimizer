// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfigurator */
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
import type {
    Mapping, PlainObject, RecursivePartial, Unpacked
} from 'clientnode'
import type {Chunk, RuleSetRule, WebpackPluginInstance} from 'webpack'

import type {EntryBarrelResult} from './webpackConfiguratorParts/entryBarrel'
import type {LoaderHelper} from './webpackConfiguratorParts/loaderHelper'
import type {
    GenericLoader,
    Loader,
    ResolvedConfiguration,
    RuleSet,
    WebpackConfiguration,
    WebpackPlugins
} from './type'

import {
    extend,
    importFilesystemAPI,
    isPlainObject,
    Logger,
    mask,
    optionalImport,
    represent
} from 'clientnode'
import {join, relative, resolve} from 'path'
import util from 'util'
import webpack from 'webpack'
const {HotModuleReplacementPlugin} = webpack

import getConfiguration from './configurator'
import {normalizePaths} from './helper'
import {
    createModuleConsolidationPlugin
} from './webpackConfiguratorParts/deduplication'
import {
    collapseMultiModuleEntries,
    createBarrelModuleRemovalPlugin,
    createBarrelSideEffectsRules,
    isJestTestRun
} from './webpackConfiguratorParts/entryBarrel'
import {
    createImplicitExternalsHandler
} from './webpackConfiguratorParts/externals'
import {determineLibraryName} from './webpackConfiguratorParts/libraryName'
import {
    createDataLoader, createFontLoaders, createImageLoader
} from './webpackConfiguratorParts/assetLoaders'
import {
    applyCoverageInstrumentation, createLoaderHelper
} from './webpackConfiguratorParts/loaderHelper'
import {
    createHTMLLoaders, createScriptLoader, createTemplateLoader
} from './webpackConfiguratorParts/loaders'
import {
    createStyleLoader, createStyleUse
} from './webpackConfiguratorParts/styleLoaders'
import {log} from './webpackConfiguratorParts/log'
import {loadPlugins} from './webpackConfiguratorParts/optionalImports'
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
} from './webpackConfiguratorParts/plugins'

// Wait until optional filesystem modules have been loaded.
await importFilesystemAPI()

export {log}
Logger.configureAllInstances({
    level: ['debug', 'development'].includes(process.env.NODE_ENV ?? '') ?
        'debug' :
        'warn'
})

const plugins: WebpackPlugins = await loadPlugins()
// endregion
const configuration: ResolvedConfiguration = await getConfiguration()
Logger.configureAllInstances({level: configuration.debug ? 'debug' : 'warn'})

const {module} = configuration
// region initialization
const libraryName = determineLibraryName(configuration)
/// region plugins
const pluginInstances: WebpackConfiguration['plugins'] = []
//// region define modules to ignore
pluginInstances.push(...createIgnorePlugins(configuration))
//// endregion
//// region define modules to replace
pluginInstances.push(...createModuleReplacementPlugins(configuration))
//// endregion
//// region generate html file
const htmlPluginInstances: Array<WebpackPluginInstance> =
    createHTMLPlugins(configuration, plugins)
const htmlAvailable: boolean = htmlPluginInstances.length > 0
pluginInstances.push(...htmlPluginInstances)
//// endregion
//// region generate favicons
pluginInstances.push(...createFaviconPlugins(
    configuration, plugins, htmlAvailable
))
//// endregion
//// region provide offline functionality
pluginInstances.push(...createOfflinePlugins(
    configuration, plugins, htmlAvailable
))
//// endregion
//// region provide build environment
pluginInstances.push(...createBuildEnvironmentPlugins(configuration))
//// endregion
//// region modules/assets
///// region apply module pattern
pluginInstances.push(...createModulePatternPlugins(configuration))
///// endregion
///// region in-place configured assets in the main HTML file
pluginInstances.push(...createInPlaceAssetsPlugins(
    configuration, plugins, htmlAvailable
))
///// endregion
///// region mark empty JavaScript modules as dummy
if (!(
    configuration.needed.javaScript ||
    configuration.needed.javaScriptExtension ||
    configuration.needed.typeScript ||
    configuration.needed.typeScriptExtension
))
    configuration.files.compose.javaScript = resolve(
        configuration.path.target.asset.javaScript, '.__dummy__.compiled.js'
    )
///// endregion
///// region extract cascading style sheets
pluginInstances.push(...createStyleExtractionPlugins(configuration, plugins))
///// endregion
///// region performs implicit external logic
if (configuration.injection.external.modules === '__implicit__')
    configuration.injection.external.modules =
        createImplicitExternalsHandler(configuration)
///// endregion
//// endregion
//// region apply final HTML modifications/fixes
pluginInstances.push(...createHTMLTransformationPlugins(
    configuration, plugins, htmlAvailable
))
//// endregion
//// region context replacements
pluginInstances.push(
    ...createContextReplacementPlugins(configuration, import.meta)
)
//// endregion
//// region consolidate duplicated module requests
if (module.enforceDeduplication)
    pluginInstances.push(
        createModuleConsolidationPlugin(configuration.path.context)
    )
//// endregion
/// endregion
/// region loader helper
applyCoverageInstrumentation(configuration)

const loader: Loader = {} as unknown as Loader

const loaderHelper: LoaderHelper = createLoaderHelper(configuration, loader)
const {evaluateAdditionalLoaderConfiguration} = loaderHelper

const cssUse: RuleSet = await createStyleUse(configuration, loaderHelper)

const genericLoader: GenericLoader = {
    // Convert to compatible native web types.
    ejs: await createTemplateLoader(configuration, loaderHelper),
    script: await createScriptLoader(configuration, loaderHelper),
    html: await createHTMLLoaders(configuration, loaderHelper),
    // Load dependencies.
    style: createStyleLoader(configuration, loaderHelper, cssUse),
    // Optimize loaded assets.
    font: await createFontLoaders(configuration, loaderHelper),
    image: await createImageLoader(configuration, loaderHelper),
    data: await createDataLoader(configuration, loaderHelper)
}

extend(loader, genericLoader)

if (
    configuration.files.compose.cascadingStyleSheet && plugins.MiniCSSExtract
) {
    /*
        NOTE: We have to remove the client side JavaScript hmr style loader
        first.
    */
    loader.style.use.shift()
    loader.style.use.unshift({loader: plugins.MiniCSSExtract.loader})
}
/// endregion
/// region apply runtime dev helper
/*
    NOTE: Disable automatic injection to avoid injection in all chunks and as
    last module which would shadow main module (e.g. index).
    So we inject live reload and hot module replacement manually.
*/
if (
    htmlAvailable &&
    configuration.debug &&
    configuration.development.server.liveReload &&
    !Object.prototype.hasOwnProperty.call(
        configuration.injection.entry.normalized, 'developmentHandler'
    ) &&
    (
        configuration.development.includeClient ||
        typeof configuration.development.includeClient !== 'boolean' &&
        ['serve', 'test:browser'].includes(
            configuration.givenCommandLineArguments[2]
        )
    )
) {
    configuration.injection.entry.normalized.developmentHandler = [
        'webpack-dev-server/client/index.js?' +
        'live-reload=true' +
        `&hot=${configuration.development.server.hot ? 'true' : 'false'}` +
        `&http${configuration.development.server.https ? 's' : ''}://` +
        `${configuration.development.server.host}:` +
        String(configuration.development.server.port)
    ]

    if (configuration.development.server.hot) {
        configuration.injection.entry.normalized.developmentHandler
            .push('webpack/hot/dev-server.js')
        configuration.development.server.hot = false

        pluginInstances.push(new HotModuleReplacementPlugin())
    }
}
/// endregion
// endregion
// region plugins
for (const pluginConfiguration of configuration.plugins) {
    type Initializer = new (..._parameters: Array<unknown>) =>
        Unpacked<WebpackConfiguration['plugins']>

    let plugin: (
        {default: Mapping<Initializer>} | Mapping<Initializer> | null
    ) = await optionalImport(pluginConfiguration.name.module)
    if (plugin) {
        if ('default' in plugin)
            plugin = plugin.default as Mapping<Initializer>

        pluginInstances.push(
            (new (plugin[pluginConfiguration.name.initializer])(
                ...pluginConfiguration.parameters
            ))
        )
    } else
        void log.warn(
            `Configured plugin module "${pluginConfiguration.name.module}"`,
            'could not be loaded.'
        )
}
// endregion
// region minimizer and image compression
// NOTE: This plugin should be loaded at last to ensure that all emitted images
// ran through.
if (!module.optimizer.minimizer) {
    module.optimizer.minimizer = []

    if (plugins.Minimizer)
        module.optimizer.minimizer.push(
            new plugins.Minimizer(module.optimizer.javaScript)
        )
    else
        /*
            NOTE: An empty list would disable webpack's own default
            minimizer, so fall back to it.
        */
        module.optimizer.minimizer.push('...')

    if (plugins.Minimizer)
        module.optimizer.minimizer.push(
            new plugins.Minimizer(module.optimizer.image.content)
        )
}
// endregion
// region configuration
let customConfiguration: PlainObject = {}
if (configuration.path.configuration.json)
    try {
        import.meta.resolve(configuration.path.configuration.json)

        try {
            customConfiguration = await import(
                configuration.path.configuration.json
            ) as PlainObject
        } catch (error) {
            void log.debug(
                'Importing provided json webpack configuration file path',
                `under "${configuration.path.configuration.json}" failed:`,
                represent(error)
            )
        }
    } catch {
        void log.debug(
            'Optional configuration file',
            `"${configuration.path.configuration.json}" not available.`
        )
    }

// region collapse multi-module ("multi-main") entry chunks into a barrel
const jestTestRun: boolean =
    isJestTestRun(configuration.givenCommandLineArguments)
const entryBarrel: EntryBarrelResult =
    await collapseMultiModuleEntries(configuration, jestTestRun)
if (entryBarrel.generatedBarrelModuleFilePaths.length)
    pluginInstances.push(createBarrelModuleRemovalPlugin(
        entryBarrel.generatedBarrelModuleFilePaths
    ))
// endregion

export let webpackConfiguration: WebpackConfiguration = extend<
    WebpackConfiguration
>(
    true,
    {
        bail: !configuration.givenCommandLineArguments.includes('--watch'),
        context: configuration.path.context,
        devtool: configuration.development.tool,
        devServer: configuration.development.server as
            WebpackConfiguration['devServer'],
        experiments: {
            futureDefaults: true,
            outputModule: true,
            /*
                "futureDefaults" would enable webpack's native css support
                which disables the configured "mini-css-extract-plugin"
                pipeline (naming outputs "<name>.css.css" instead of
                "<name>.compiled.css").
            */
            css: false,
            /*
                "futureDefaults" would enable webpack's native html support
                which conflicts with the configured ejs / html plugin
                pipeline.
            */
            html: false,
            /*
                "futureDefaults" would enable webpack's native type stripping
                which cannot handle ".tsx" files; typescript sources are
                transpiled via babel instead.
            */
            typescript: false
        },
        // region input
        entry: entryBarrel.normalizedEntryInjection,
        externals: configuration.injection.external.modules,
        resolve: {
            alias: module.aliases,
            aliasFields: configuration.package.aliasPropertyNames,
            /*
                Resolves imports which were rewritten to ".js" (e.g. via
                "babel-plugin-transform-rewrite-imports") back to their
                (typescript) sources.
            */
            extensionAlias: configuration.extensions.file.alias,
            extensions: configuration.extensions.file.internal,
            mainFields: configuration.package.main.propertyNames,
            mainFiles: configuration.package.main.fileNames,
            modules: normalizePaths(module.directoryNames),
            symlinks: module.resolveSymlinks,
            unsafeCache: Boolean(
                configuration.cache?.unsafe ??
                configuration.cache?.main
            )
        },
        resolveLoader: {
            alias: configuration.loader.aliases,
            aliasFields: configuration.package.aliasPropertyNames,
            extensions: configuration.loader.extensions.file,
            mainFields: configuration.package.main.propertyNames,
            mainFiles: configuration.package.main.fileNames,
            modules: configuration.loader.directoryNames,
            symlinks: configuration.loader.resolveSymlinks
        },
        // endregion
        // region output
        output: {
            assetModuleFilename: join(
                relative(
                    configuration.path.target.base,
                    configuration.path.target.asset.base
                ),
                '[name][ext]'
            ) +
            `?${configuration.hashAlgorithm}=[chunkhash]`,
            filename: relative(
                configuration.path.target.base,
                configuration.files.compose.javaScript
            ),
            globalObject: configuration.exportFormat.globalObject,
            hashFunction: configuration.hashAlgorithm,
            library: {
                name: libraryName,
                type: configuration.exportFormat.self,
                umdNamedDefine: true
            },
            path: configuration.path.target.base,
            publicPath: configuration.path.target.public
        },
        performance: configuration.performanceHints,
        /*
            NOTE: Live-reload is not working if target technology is not set to
            "web". Webpack boilerplate code may not support target
            technologies.
        */
        target: configuration.targetTechnology.boilerplate,
        // endregion
        mode: configuration.debug ? 'development' : 'production',
        module: {
            parser: {
                javascript: {
                    dynamicImportMode:
                        configuration.inPlace.externalLibrary.dynamic ?
                            'eager' :
                            'lazy'
                }
            },
            rules: (
                createBarrelSideEffectsRules(entryBarrel).concat(
                    module.additional.pre.map(
                        evaluateAdditionalLoaderConfiguration
                    )
                ) as Array<(RuleSetRule | '...')>
            ).concat(
                loader.ejs,

                loader.script,

                loader.html.main,
                loader.html.ejs,
                loader.html.html,

                loader.style,

                loader.font.eot,
                loader.font.svg,
                loader.font.ttf,
                loader.font.woff,

                loader.image,
                loader.data,

                module.additional.post
                    .map(evaluateAdditionalLoaderConfiguration)
            )
        },
        node: configuration.nodeEnvironment,
        optimization: {
            chunkIds: configuration.debug ? 'named' : 'total-size',
            moduleIds: configuration.debug ? 'named' : 'size',
            /*
                NOTE: The dev-server ("serve") emits a non-module runtime.
                Re-bundling an already webpack-bundled dependency that
                externalizes its own dependencies then produces two
                module-scope bindings with webpack's deterministic
                "<name>__WEBPACK_IMPORTED_MODULE_0__" name in one function
                scope: the downstream external import and the library's
                internal harmony import. Via "var" hoisting they merge, so the
                dependency's re-export facade references itself and any access
                (e.g. "new Logger()") recurses endlessly. Scope hoisting
                renames those bindings uniquely and dissolves the collision. It
                is on by default for the production "build" but has to be forced
                for the development server.
            */
            concatenateModules:
                configuration.givenCommandLineArguments[2] === 'serve' ||
                undefined,
            // region common chunks
            splitChunks: extend<NonNullable<
                WebpackConfiguration['optimization']
            >['splitChunks']>(
                true,
                (
                    !configuration.injection.chunks ||
                    configuration.targetTechnology.payload === 'node' ||
                    jestTestRun
                ) ?
                    {
                        cacheGroups: {
                            default: false,
                            defaultVendors: false
                        }
                    } :
                    {
                        chunks: 'all',
                        cacheGroups: {
                            defaultVendors: {
                                chunks: (chunk: Chunk): boolean => {
                                    if (configuration.inPlace.javaScript)
                                        for (const name of Object.keys(
                                            configuration.inPlace.javaScript
                                        ))
                                            if (
                                                name === '*' ||
                                                name === chunk.name
                                            )
                                                return false

                                    return true
                                },
                                priority: -10,
                                reuseExistingChunk: true,
                                test: /[\\/]node_modules[\\/]/
                            }
                        }
                    },
                configuration.injection.chunks
            ),
            // endregion
            ...mask(
                module.optimizer as unknown as Mapping<unknown>,
                {
                    exclude: {
                        cssnano: true,
                        data: true,
                        font: true,
                        htmlMinifier: true,
                        image: true,
                        javaScript: true
                    }
                }
            )
        } as Partial<WebpackConfiguration['optimization']>,
        plugins: pluginInstances
    },
    configuration.cache?.main ? {cache: configuration.cache.main} : {},
    configuration.webpack,
    customConfiguration
)

if (configuration.nodeENV !== null)
    if (typeof webpackConfiguration.optimization === 'object')
        webpackConfiguration.optimization.nodeEnv = configuration.nodeENV
    else
        webpackConfiguration.optimization = {nodeEnv: configuration.nodeENV}
if (
    Array.isArray(module.skipParseRegularExpressions) ?
        module.skipParseRegularExpressions.length :
        module.skipParseRegularExpressions
)
    if (typeof webpackConfiguration.module === 'object')
        webpackConfiguration.module.noParse =
            module.skipParseRegularExpressions
    else
        webpackConfiguration.module = {
            noParse: module.skipParseRegularExpressions
        }

if (configuration.path.configuration.javaScript)
    try {
        import.meta.resolve(configuration.path.configuration.javaScript)

        let result = await optionalImport<null | PlainObject>(
            configuration.path.configuration.javaScript
        )
        if (isPlainObject(result)) {
            if ('default' in result)
                result = result.default as PlainObject

            if ('replaceWebOptimizer' in result)
                webpackConfiguration = result.replaceWebOptimizer as
                    unknown as
                    WebpackConfiguration
            else
                extend(
                    true,
                    webpackConfiguration,
                    result as RecursivePartial<WebpackConfiguration>
                )
        } else
            void log.debug(
                'Failed to load given JavaScript configuration file path',
                `"${configuration.path.configuration.javaScript}".`
            )
    } catch {
        void log.debug(
            'Optional configuration file script',
            `"${configuration.path.configuration.javaScript}" not available.`
        )
    }

void log.debug(
    'Using internal configuration:',
    util.inspect(configuration, {depth: null})
)
void log.debug('-----------------------------------------------------------')
void log.debug(
    'Using webpack configuration:',
    util.inspect(webpackConfiguration, {depth: null})
)

// endregion
export default webpackConfiguration
