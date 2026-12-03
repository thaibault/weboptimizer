// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/plugins */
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
import type {EvaluationResult, PositiveEvaluationResult} from 'clientnode'
import type {
    Compiler,
    Compilation as CompilationType,
    IgnorePlugin as IgnorePluginType,
    WebpackPluginInstance
} from 'webpack'
import type {
    InjectManifestOptions as WorkboxInjectManifestOptions
} from 'workbox-build'

import type {
    AssetPathConfiguration,
    IgnorePattern,
    InPlaceConfiguration,
    ResolvedConfiguration,
    WebpackPlugins
} from '../type'

import {evaluate, extend, isFileSync} from 'clientnode'
import {relative} from 'path'
import webpack from 'webpack'
const {
    Compilation,
    ContextReplacementPlugin,
    DefinePlugin,
    IgnorePlugin,
    NormalModuleReplacementPlugin,
    ProvidePlugin,
    sources: {RawSource: WebpackRawSource}
} = webpack

import {determineAssetType} from '../helper'
import HTMLTransformation from '../plugins/HTMLTransformation'
import InPlaceAssetsIntoHTML from '../plugins/InPlaceAssetsIntoHTML'
import RemoveStyleOnlyScripts from '../plugins/RemoveStyleOnlyScripts'
// endregion
/**
 * Creates plugins ignoring configured module patterns.
 * @param configuration - Resolved configuration.
 * @returns Created plugins.
 */
export const createIgnorePlugins = (
    configuration: ResolvedConfiguration
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    for (const pattern of ([] as Array<IgnorePattern>).concat(
        configuration.injection.ignorePattern
    )) {
        if (
            typeof (pattern as {contextRegExp: string}).contextRegExp ===
                'string'
        )
            (pattern as {contextRegExp: RegExp}).contextRegExp =
                new RegExp((pattern as {contextRegExp: string}).contextRegExp)

        if (
            typeof (pattern as {resourceRegExp: string}).resourceRegExp ===
                'string'
        )
            (pattern as {resourceRegExp: RegExp}).resourceRegExp =
                new RegExp((pattern as {resourceRegExp: string}).resourceRegExp)

        instances.push(
            new IgnorePlugin(pattern as IgnorePluginType['options'])
        )
    }

    return instances
}
/**
 * Creates plugins replacing configured module requests.
 * @param configuration - Resolved configuration.
 * @returns Created plugins.
 */
export const createModuleReplacementPlugins = (
    configuration: ResolvedConfiguration
): Array<WebpackPluginInstance> => {
    const {module} = configuration
    const instances: Array<WebpackPluginInstance> = []

    for (const [source, replacement] of Object.entries(
        module.replacements.normal
    )) {
        const search = new RegExp(source)

        instances.push(new NormalModuleReplacementPlugin(
            search,
            (resource: {request: string}): void => {
                resource.request = resource.request.replace(search, replacement)
            }
        ))
    }

    return instances
}
/**
 * Creates plugins generating all configured HTML files with an existing
 * template.
 * @param configuration - Resolved configuration.
 * @param plugins - Available optional plugins.
 * @returns Created plugins.
 */
export const createHTMLPlugins = (
    configuration: ResolvedConfiguration, plugins: WebpackPlugins
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    if (plugins.HTML)
        for (const htmlConfiguration of configuration.files.html)
            if (isFileSync(htmlConfiguration.template.filePath))
                instances.push(new plugins.HTML({
                    ...htmlConfiguration,
                    template: htmlConfiguration.template.request
                }))

    return instances
}
/**
 * Creates plugins generating favicons.
 * @param configuration - Resolved configuration.
 * @param plugins - Available optional plugins.
 * @param htmlAvailable - Indicates whether an HTML file is generated.
 * @returns Created plugins.
 */
export const createFaviconPlugins = (
    configuration: ResolvedConfiguration,
    plugins: WebpackPlugins,
    htmlAvailable: boolean
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    if (
        htmlAvailable &&
        Object.prototype.hasOwnProperty.call(configuration, 'favicon') &&
        plugins.Favicon &&
        isFileSync(([] as Array<string>).concat(configuration.favicon.logo)[0])
    )
        instances.push(new plugins.Favicon(configuration.favicon))

    return instances
}
/**
 * Creates plugins providing offline functionality. Excludes in-placed
 * assets from offline caching.
 * @param configuration - Resolved configuration.
 * @param plugins - Available optional plugins.
 * @param htmlAvailable - Indicates whether an HTML file is generated.
 * @returns Created plugins.
 */
export const createOfflinePlugins = (
    configuration: ResolvedConfiguration,
    plugins: WebpackPlugins,
    htmlAvailable: boolean
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    if (
        htmlAvailable &&
        configuration.offline &&
        Object.prototype.hasOwnProperty.call(plugins, 'offline')
    ) {
        if (!['serve', 'test:browser'].includes(
            configuration.givenCommandLineArguments[2]
        ))
            for (const [name, extension] of Object.entries({
                cascadingStyleSheet: 'css',
                javaScript: 'js'
            })) {
                const type: keyof InPlaceConfiguration =
                    name as keyof InPlaceConfiguration
                if (configuration.inPlace[type]) {
                    const matches: Array<string> =
                        Object.keys(configuration.inPlace[type])
                    if (!Array.isArray(
                        configuration.offline.common.excludeChunks
                    ))
                        configuration.offline.common.excludeChunks = []
                    for (const name of matches)
                        configuration.offline.common.excludeChunks.push(
                            relative(
                                configuration.path.target.base,
                                configuration.path.target.asset[
                                    type as keyof AssetPathConfiguration
                                ]
                            ) +
                            `${name}.${extension}?` +
                            `${configuration.hashAlgorithm}=*`
                        )
                }
            }

        if (plugins.offline) {
            if (
                ([] as Array<string>)
                    .concat(configuration.offline.use)
                    .includes('injectionManifest')
            )
                instances.push(new plugins.offline.InjectManifest(
                    extend<WorkboxInjectManifestOptions>(
                        true,
                        configuration.offline.common,
                        configuration.offline.injectionManifest
                    )
                ))
            if (
                ([] as Array<string>)
                    .concat(configuration.offline.use)
                    .includes('generateServiceWorker')
            )
                instances.push(new plugins.offline.GenerateSW(extend(
                    true,
                    configuration.offline.common,
                    configuration.offline.generateServiceWorker
                )))
        }
    }

    return instances
}
/**
 * Creates plugins providing build definitions and modules.
 * @param configuration - Resolved configuration.
 * @returns Created plugins.
 */
export const createBuildEnvironmentPlugins = (
    configuration: ResolvedConfiguration
): Array<WebpackPluginInstance> => {
    const {module} = configuration
    const instances: Array<WebpackPluginInstance> = []

    if (Object.prototype.hasOwnProperty.call(
        configuration.buildContext, 'definitions'
    ))
        instances.push(
            new DefinePlugin(configuration.buildContext.definitions)
        )
    if (module.provide)
        instances.push(new ProvidePlugin(module.provide))

    return instances
}
/**
 * Creates a plugin wrapping assets into their configured asset pattern.
 * @param configuration - Resolved configuration.
 * @returns Created plugins.
 */
export const createModulePatternPlugins = (
    configuration: ResolvedConfiguration
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    instances.push({apply: (compiler: Compiler): void => {
        const name = 'ApplyModulePattern'

        compiler.hooks.compilation.tap(
            name,
            (compilation: CompilationType): void => {
                compilation.hooks.processAssets.tap(
                    {
                        name,
                        additionalAssets: true,
                        stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONS
                    },
                    (assets): void => {
                        for (const [request, asset] of Object.entries(assets)) {
                            const filePath: string =
                                request.replace(/\?[^?]+$/, '')
                            const type: null | string = determineAssetType(
                                filePath,
                                configuration.buildContext.types,
                                configuration.path
                            )

                            if (
                                type &&
                                Object.prototype.hasOwnProperty.call(
                                    configuration.assetPattern, type
                                ) &&
                                (new RegExp(
                                    configuration.assetPattern[type]
                                        .includeFilePathRegularExpression
                                )).test(filePath) &&
                                !(new RegExp(
                                    configuration.assetPattern[type]
                                        .excludeFilePathRegularExpression
                                )).test(filePath)
                            ) {
                                const source: Buffer | string = asset.source()
                                if (typeof source === 'string')
                                    compilation.assets[request] =
                                        new WebpackRawSource(
                                            configuration.assetPattern[type]
                                                .pattern.replace(
                                                    /\{1}/g,
                                                    source.replace(/\$/g, '$$$')
                                                )
                                        )
                            }
                        }
                    }
                )
            }
        )
    }})

    return instances
}
/**
 * Creates a plugin in-placing configured assets into the main HTML file.
 * @param configuration - Resolved configuration.
 * @param plugins - Available optional plugins.
 * @param htmlAvailable - Indicates whether an HTML file is generated.
 * @returns Created plugins.
 */
export const createInPlaceAssetsPlugins = (
    configuration: ResolvedConfiguration,
    plugins: WebpackPlugins,
    htmlAvailable: boolean
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    if (
        plugins.HTML &&
        htmlAvailable &&
        !['serve', 'test:browser']
            .includes(configuration.givenCommandLineArguments[2]) &&
        (
            configuration.inPlace.cascadingStyleSheet &&
            Object.keys(configuration.inPlace.cascadingStyleSheet).length ||
            configuration.inPlace.javaScript &&
            Object.keys(configuration.inPlace.javaScript).length
        )
    )
        instances.push(new InPlaceAssetsIntoHTML({
            cascadingStyleSheet: configuration.inPlace.cascadingStyleSheet,
            javaScript: configuration.inPlace.javaScript,
            htmlPlugin: plugins.HTML
        }))

    return instances
}
/**
 * Creates plugins extracting cascading style sheets into files.
 * @param configuration - Resolved configuration.
 * @param plugins - Available optional plugins.
 * @returns Created plugins.
 */
export const createStyleExtractionPlugins = (
    configuration: ResolvedConfiguration, plugins: WebpackPlugins
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    const cssOutputPath: string | ((_asset: unknown) => string) =
        configuration.files.compose.cascadingStyleSheet
    if (cssOutputPath && plugins.MiniCSSExtract) {
        instances.push(new plugins.MiniCSSExtract({
            filename: typeof cssOutputPath === 'string' ?
                relative(configuration.path.target.base, cssOutputPath) :
                cssOutputPath
        }))
        /*
            NOTE: Chunks consisting of extracted style sheets only would
            result in nearly empty and useless java script files.
        */
        instances.push(
            new RemoveStyleOnlyScripts({loader: plugins.MiniCSSExtract.loader})
        )
    }

    return instances
}
/**
 * Creates plugins applying final HTML modifications.
 * @param configuration - Resolved configuration.
 * @param plugins - Available optional plugins.
 * @param htmlAvailable - Indicates whether an HTML file is generated.
 * @returns Created plugins.
 */
export const createHTMLTransformationPlugins = (
    configuration: ResolvedConfiguration,
    plugins: WebpackPlugins,
    htmlAvailable: boolean
): Array<WebpackPluginInstance> => {
    const instances: Array<WebpackPluginInstance> = []

    if (htmlAvailable && plugins.HTML)
        instances.push(new HTMLTransformation({
            hashAlgorithm: configuration.hashAlgorithm,
            htmlPlugin: plugins.HTML,
            files: configuration.files.html
        }))

    return instances
}
/**
 * Creates plugins replacing configured contexts. Given expressions can
 * reference the configuration and the configurator's "import.meta".
 * @param configuration - Resolved configuration.
 * @param metaImport - "import.meta" to provide to evaluated expressions.
 * @returns Created plugins.
 */
export const createContextReplacementPlugins = (
    configuration: ResolvedConfiguration, metaImport: ImportMeta
): Array<WebpackPluginInstance> => {
    const {module} = configuration
    const instances: Array<WebpackPluginInstance> = []

    for (const contextReplacement of module.replacements.context)
        instances.push(new ContextReplacementPlugin(...(
            contextReplacement.map((value: string): RegExp | string => {
                const evaluated: EvaluationResult<RegExp | string> =
                    evaluate<RegExp | string>(
                        value, {scope: {configuration, metaImport}}
                    )

                if (evaluated.error)
                    throw new Error(
                        'Error occurred during processing given context ' +
                        `replacement: ${evaluated.error}`
                    )

                return (evaluated as PositiveEvaluationResult<RegExp | string>)
                    .result
            }) as [RegExp, string]
        )))

    return instances
}
