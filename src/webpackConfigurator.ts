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
    AnyFunction,
    EvaluationResult,
    Mapping,
    PlainObject,
    PositiveEvaluationResult,
    RecursivePartial,
    Unpacked
} from 'clientnode'
import type {Transformer as PostcssTransformer} from 'postcss'
import type PostcssNode from 'postcss/lib/node'
import type {
    Chunk,
    Compiler,
    Compilation as CompilationType,
    IgnorePlugin as IgnorePluginType,
    RuleSetRule
} from 'webpack'
import type {
    InjectManifestOptions as WorkboxInjectManifestOptions
} from 'workbox-build'

import type {LoaderConfiguration as EJSLoaderConfiguration} from './ejsLoader'
import type {
    AdditionalLoaderConfiguration,
    AssetPathConfiguration,
    GenericLoader,
    HTMLConfiguration,
    IgnorePattern,
    InPlaceConfiguration,
    Loader,
    PackageDescriptor,
    RedundantRequest,
    ResolvedConfiguration,
    RuleSet,
    RuleSetItem,
    WebpackConfiguration,
    WebpackExtendedResolveData,
    WebpackLoader,
    WebpackLoaderConfiguration,
    WebpackLoaderIndicator,
    WebpackPlugin,
    WebpackPlugins,
    WebpackResolveData
} from './type'

import {
    convertToValidVariableName,
    evaluate,
    evaluateOrThrowError as evaluateOrThrowErrorBase,
    escapeRegularExpressions,
    extend,
    importFilesystemAPI,
    isFileSync,
    isObject,
    isPlainObject,
    Logger,
    mask,
    optionalImport,
    represent,
    UTILITY_SCOPE
} from 'clientnode'
import {rm, writeFile} from 'fs/promises'
import {extname, join, relative, resolve} from 'path'
import util from 'util'
import webpack from 'webpack'
const {
    Compilation,
    ContextReplacementPlugin,
    DefinePlugin,
    HotModuleReplacementPlugin,
    IgnorePlugin,
    NormalModuleReplacementPlugin,
    ProvidePlugin,
    sources: {RawSource: WebpackRawSource}
} = webpack

import getConfiguration from './configurator'
import {
    determineAssetType,
    determineExternalRequest,
    determineModuleFilePath,
    determineStyleExport,
    getClosestPackageDescriptor,
    isFilePathInLocation,
    normalizePaths,
    stripLoader
} from './helper'
import InPlaceAssetsIntoHTML from './plugins/InPlaceAssetsIntoHTML'
import HTMLTransformation from './plugins/HTMLTransformation'
import RemoveStyleOnlyScripts from './plugins/RemoveStyleOnlyScripts'

// Wait until optional filesystem modules have been loaded.
await importFilesystemAPI()

/// region optional imports
const postcssCSSnano = (
    await optionalImport<typeof import('cssnano')>('cssnano')
)?.default
const postcssFontpath =
    (await optionalImport<typeof import('postcss-fontpath')>(
        'postcss-fontpath'
    ))?.default
const postcssImport =
    (await optionalImport<{default: typeof import('postcss-import')}>(
        'postcss-import'
    ))?.default
const postcssSprites =
    (await optionalImport<typeof import('postcss-sprites')>(
        'postcss-sprites'
    ))?.default

type UpdateRule = (
    _node: PostcssNode, _token: PostcssNode, _image: Mapping<unknown>
) => void
const updateRule: undefined | UpdateRule =
    (await optionalImport<{default: {updateRule: UpdateRule}}>(
        /*
            NOTE: The file extension is needed since native module resolution
            does not support extension less specifiers.
        */
        'postcss-sprites/lib/core.js'
    ))?.default.updateRule
/**
 * Converts a legacy (postcss 7) plugin into a visitor based one which runs
 * after all other plugins have finished.
 *
 * NOTE: Postcss 8 runs legacy plugins during its initial root pass which
 * happens before any visitor based plugin (like "postcss-mixins" or
 * "postcss-nested") had the chance to resolve its constructs. A legacy plugin
 * would therefore see (and modify) not yet resolved declarations like mixin
 * definitions and its modifications would get lost during their later
 * expansion.
 * @param transformer - Legacy plugin to defer.
 * @returns Wrapped visitor based plugin.
 */
const deferTransformer = (
    transformer: PostcssTransformer
): PostcssTransformer =>
    ({
        postcssPlugin: transformer.postcssPlugin,
        OnceExit: (
            root: Parameters<PostcssTransformer>[0],
            {result}: {result: Parameters<PostcssTransformer>[1]}
        ): ReturnType<PostcssTransformer> => transformer(root, result)
    }) as unknown as PostcssTransformer

const postcssURL =
    (await optionalImport<{default: typeof import('postcss-url')}>(
        'postcss-url'
    ))?.default
/**
 * Converts given cssnano options from the preset name based format (cssnano
 * < 10), e.g. '{preset: ["default", {pluginName: false}]}', into the format
 * needed by cssnano >= 10 which only accepts imported preset functions
 * together with "disable" and "options" lists. Plugin settings for plugins
 * which are not part of the chosen preset are dropped since older cssnano
 * versions ignored them as well. If no imported preset can be found (cssnano
 * < 10) given options are returned unchanged.
 * @param options - Options for cssnano to normalize.
 * @returns A promise resolving to the normalized options.
 */
const normalizeCSSnanoOptions = async (
    options: PlainObject
): Promise<Mapping<unknown>> => {
    const givenPreset = options.preset as unknown
    if (!(
        typeof givenPreset === 'string' ||
        Array.isArray(givenPreset) && typeof givenPreset[0] === 'string'
    ))
        return options

    const [name, presetOptions = {}] = (
        Array.isArray(givenPreset) ? givenPreset : [givenPreset]
    ) as [string, Mapping<unknown>?]

    const preset = (await optionalImport<{default?: AnyFunction}>(
        `cssnano/presets/${name}`
    ))?.default
    if (!preset)
        return options

    const presetEntries = (preset as unknown as Mapping<unknown>)[
        Symbol.for('cssnano.presetEntries') as unknown as string
    ]
    const knownPluginNames = new Set<string>(
        Array.isArray(presetEntries) ?
            (presetEntries as Array<[unknown, string]>).map(
                ([, pluginName]) => pluginName
            ) :
            []
    )

    const disable: Array<string> = []
    const pluginOptions: Mapping<PlainObject> = {}
    for (const [pluginName, value] of Object.entries(presetOptions))
        if (knownPluginNames.has(pluginName))
            if (
                value === false ||
                isPlainObject(value) && value.exclude === true
            )
                disable.push(pluginName)
            else if (isPlainObject(value))
                pluginOptions[pluginName] = value

    const result: Mapping<unknown> = {...options, preset}
    if (disable.length)
        result.disable = disable
    if (Object.keys(pluginOptions).length)
        result.options = pluginOptions

    return result
}
/// endregion
export const log = new Logger({name: 'weboptimizer.webpack-configurator'})
Logger.configureAllInstances({
    level: ['debug', 'development'].includes(process.env.NODE_ENV ?? '') ?
        'debug' :
        'warn'
})

const pluginNameResourceMapping: Mapping = {
    Favicon: 'favicons-webpack-plugin',
    HTML: 'html-webpack-plugin',
    MiniCSSExtract: 'mini-css-extract-plugin',
    Minimizer: 'minimizer-webpack-plugin',
    offline: 'workbox-webpack-plugin'
}

const plugins: WebpackPlugins = {}

for (const [name, alias] of Object.entries(pluginNameResourceMapping)) {
    const plugin: null | WebpackPlugin | {default: WebpackPlugin} =
        await optionalImport(alias)
    if (plugin)
        if ('default' in plugin)
            plugins[name] = plugin.default as WebpackPlugin
        else
            plugins[name] = plugin
    else
        void log.debug(`Optional webpack plugin "${name}" not available.`)
}

// endregion
const configuration: ResolvedConfiguration = await getConfiguration()
Logger.configureAllInstances({level: configuration.debug ? 'debug' : 'warn'})

const {module} = configuration
// region initialization
/// region determine library name
const exportFormatsNeedingAValidVariableName =
    ['assign', 'global', 'this', 'var', 'window']
const exportFormatsNeedingUnsetLibraryName = ['modern-module']

let libraryName: Array<string> | string | undefined
if (!exportFormatsNeedingUnsetLibraryName.includes(
    configuration.exportFormat.self
)) {
    if (configuration.libraryName)
        libraryName = configuration.libraryName
    else if (Object.keys(configuration.injection.entry.normalized).length > 1)
        libraryName = '[name]'
    else {
        libraryName = configuration.name
        if (exportFormatsNeedingAValidVariableName.includes(
            configuration.exportFormat.self
        ))
            libraryName = convertToValidVariableName(libraryName)
    }
    if (libraryName === '*')
        libraryName = exportFormatsNeedingAValidVariableName.includes(
            configuration.exportFormat.self
        ) ?
            Object.keys(
                configuration.injection.entry.normalized
            ).map((name: string): string => convertToValidVariableName(name)) :
            undefined
}
/// endregion
/// region plugins
const pluginInstances: WebpackConfiguration['plugins'] = []
//// region define modules to ignore
for (const pattern of ([] as Array<IgnorePattern>).concat(
    configuration.injection.ignorePattern
)) {
    if (typeof (pattern as {contextRegExp: string}).contextRegExp === 'string')
        (pattern as {contextRegExp: RegExp}).contextRegExp =
            new RegExp((pattern as {contextRegExp: string}).contextRegExp)

    if (
        typeof (pattern as {resourceRegExp: string}).resourceRegExp ===
            'string'
    )
        (pattern as {resourceRegExp: RegExp}).resourceRegExp =
            new RegExp((pattern as {resourceRegExp: string}).resourceRegExp)

    pluginInstances.push(
        new IgnorePlugin(pattern as IgnorePluginType['options'])
    )
}
//// endregion
//// region define modules to replace
for (const [source, replacement] of Object.entries(
    module.replacements.normal
)) {
    const search = new RegExp(source)

    pluginInstances.push(new NormalModuleReplacementPlugin(
        search,
        (resource: {request: string}): void => {
            resource.request = resource.request.replace(search, replacement)
        }
    ))
}
//// endregion
//// region generate html file
let htmlAvailable = false
if (plugins.HTML)
    for (const htmlConfiguration of configuration.files.html)
        if (isFileSync(htmlConfiguration.template.filePath)) {
            pluginInstances.push(new plugins.HTML({
                ...htmlConfiguration,
                template: htmlConfiguration.template.request
            }))
            htmlAvailable = true
        }
//// endregion
//// region generate favicons
if (
    htmlAvailable &&
    Object.prototype.hasOwnProperty.call(configuration, 'favicon') &&
    plugins.Favicon &&
    isFileSync(([] as Array<string>).concat(configuration.favicon.logo)[0])
)
    pluginInstances.push(new plugins.Favicon(configuration.favicon))
//// endregion
//// region provide offline functionality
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
                if (!Array.isArray(configuration.offline.common.excludeChunks))
                    configuration.offline.common.excludeChunks = []
                for (const name of matches)
                    configuration.offline.common.excludeChunks.push(
                        relative(
                            configuration.path.target.base,
                            configuration.path.target.asset[
                                type as keyof AssetPathConfiguration
                            ]
                        ) +
                        `${name}.${extension}?${configuration.hashAlgorithm}=*`
                    )
            }
        }

    if (plugins.offline) {
        if (
            ([] as Array<string>)
                .concat(configuration.offline.use)
                .includes('injectionManifest')
        )
            pluginInstances.push(new plugins.offline.InjectManifest(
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
            pluginInstances.push(new plugins.offline.GenerateSW(extend(
                true,
                configuration.offline.common,
                configuration.offline.generateServiceWorker
            )))
    }
}
//// endregion
//// region provide build environment
if (Object.prototype.hasOwnProperty.call(
    configuration.buildContext, 'definitions'
))
    pluginInstances.push(
        new DefinePlugin(configuration.buildContext.definitions)
    )
if (module.provide)
    pluginInstances.push(new ProvidePlugin(module.provide))
//// endregion
//// region modules/assets
///// region apply module pattern
pluginInstances.push({apply: (compiler: Compiler): void => {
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
                        const filePath: string = request.replace(/\?[^?]+$/, '')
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
                                                /\{1\}/g,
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
///// endregion
///// region in-place configured assets in the main HTML file
if (
    plugins.HTML &&
    htmlAvailable &&
    !['serve', 'test:browser']
        .includes(configuration.givenCommandLineArguments[2]) &&
    configuration.inPlace.cascadingStyleSheet &&
    Object.keys(configuration.inPlace.cascadingStyleSheet).length ||
    configuration.inPlace.javaScript &&
    Object.keys(configuration.inPlace.javaScript).length
)
    pluginInstances.push(new InPlaceAssetsIntoHTML({
        cascadingStyleSheet: configuration.inPlace.cascadingStyleSheet,
        javaScript: configuration.inPlace.javaScript,
        htmlPlugin: plugins.HTML
    }))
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
const cssOutputPath: string | ((_asset: unknown) => string) =
    configuration.files.compose.cascadingStyleSheet
if (cssOutputPath && plugins.MiniCSSExtract) {
    pluginInstances.push(new plugins.MiniCSSExtract({
        filename: typeof cssOutputPath === 'string' ?
            relative(configuration.path.target.base, cssOutputPath) :
            cssOutputPath
    }))
    /*
        NOTE: Chunks consisting of extracted style sheets only would result in
        nearly empty and useless java script files.
    */
    pluginInstances.push(
        new RemoveStyleOnlyScripts({loader: plugins.MiniCSSExtract.loader})
    )
}
///// endregion
///// region performs implicit external logic
if (configuration.injection.external.modules === '__implicit__')
    /*
        We only want to process modules from local context in library mode,
        since a concrete project using this library should combine all assets
        (and de-duplicate them) for optimal bundling results.
        NOTE: Only native JavaScript and json modules will be marked as
        external dependency.
    */
    configuration.injection.external.modules = (
        {context, request},
        callback: (
            error?: Error,
            result?: (
                Array<string> |
                boolean |
                string |
                Mapping<string | Array<string>> |
                {interop?: 'default' | 'esModule'}
            ),
            type?: string
        ) => void
    ): void => {
        if (typeof request !== 'string') {
            callback()
            return
        }

        request = request.replace(/^!+/, '')
        if (request.startsWith('/'))
            request = relative(configuration.path.context, request)

        for (const filePath of module.directoryNames)
            if (request.startsWith(filePath)) {
                request = request.substring(filePath.length)
                if (request.startsWith('/'))
                    request = request.substring(1)

                break
            }
        // region pattern based aliasing
        const filePath: null | string = determineModuleFilePath(
            request,
            {},
            {},
            {file: configuration.extensions.file.external},
            configuration.path.context,
            context,
            configuration.path.ignore,
            module.directoryNames,
            configuration.package.main.fileNames,
            configuration.package.main.propertyNames,
            configuration.package.aliasPropertyNames,
            configuration.encoding
        )

        if (filePath)
            for (const [pattern, targetConfiguration] of Object.entries(
                configuration.injection.external.aliases
            ))
                if (targetConfiguration && pattern.startsWith('^')) {
                    const regularExpression = new RegExp(pattern)
                    if (regularExpression.test(filePath)) {
                        let match = false

                        const firstKey = Object.keys(targetConfiguration)[0]
                        let target: string =
                            (targetConfiguration as Mapping)[firstKey]

                        if (typeof target !== 'string')
                            break

                        const replacementRegularExpression =
                            new RegExp(firstKey)

                        if (target.startsWith('?')) {
                            target = target.substring(1)

                            const aliasedRequest: string = request.replace(
                                replacementRegularExpression, target)

                            if (aliasedRequest !== request)
                                match = Boolean(determineModuleFilePath(
                                    aliasedRequest,
                                    {},
                                    {},
                                    {
                                        file: configuration.extensions.file
                                            .external
                                    },
                                    configuration.path.context,
                                    context,
                                    configuration.path.ignore,
                                    module.directoryNames,
                                    configuration.package.main.fileNames,
                                    configuration.package.main.propertyNames,
                                    configuration.package.aliasPropertyNames,
                                    configuration.encoding
                                ))
                        } else
                            match = true

                        if (match) {
                            request = request.replace(
                                replacementRegularExpression, target
                            )

                            break
                        }
                    }
                }
        // endregion
        const resolvedRequest: null | string = determineExternalRequest(
            request,
            configuration.path.context,
            context,
            configuration.injection.entry.normalized,
            module.directoryNames,
            module.aliases,
            module.replacements.normal,
            configuration.extensions,
            configuration.path.source.asset.base,
            configuration.path.ignore,
            module.directoryNames,
            configuration.package.main.fileNames,
            configuration.package.main.propertyNames,
            configuration.package.aliasPropertyNames,
            configuration.injection.external.implicit.pattern.include,
            configuration.injection.external.implicit.pattern.exclude,
            configuration.inPlace.externalLibrary.normal,
            configuration.inPlace.externalLibrary.special,
            configuration.encoding
        )

        if (resolvedRequest) {
            const keys: Array<string> = ['amd', 'commonjs', 'commonjs2', 'root']
            let result: (Mapping & {root?: Array<string>}) | string =
                resolvedRequest
            if (Object.prototype.hasOwnProperty.call(
                configuration.injection.external.aliases, request
            )) {
                // region normal alias replacement
                result = {default: request}
                if (
                    typeof configuration.injection.external.aliases[
                        request
                    ] === 'string'
                )
                    for (const key of keys)
                        result[key] = configuration.injection.external.aliases[
                            request
                        ] as unknown as string
                else if (
                    typeof configuration.injection.external.aliases[
                        request
                    ] === 'function'
                )
                    for (const key of keys)
                        result[key] = (
                            configuration.injection.external.aliases[
                                request
                            ] as (_request: string, _key: string) => string
                        )(request, key)
                else if (isObject(configuration.injection.external.aliases[
                    request
                ]))
                    extend(
                        result as Mapping,
                        configuration.injection.external.aliases[request] as
                            Mapping
                    )

                if (Object.prototype.hasOwnProperty.call(result, 'default'))
                    for (const key of keys)
                        if (!Object.prototype.hasOwnProperty.call(result, key))
                            result[key] = result.default
                // endregion
            }

            if (
                typeof result !== 'string' &&
                Object.prototype.hasOwnProperty.call(result, 'root') &&
                Array.isArray(result.root)
            )
                result.root = ([] as Array<string>)
                    .concat(result.root)
                    .map((name: string): string =>
                        convertToValidVariableName(name)
                    )
            const {external: exportFormat} = configuration.exportFormat

            let reference =
                exportFormat === 'umd' || typeof result === 'string' ?
                    result :
                    result[exportFormat]

            if (
                typeof reference === 'string' &&
                ['window', 'var'].includes(exportFormat)
            )
                reference = convertToValidVariableName(reference)

            callback(undefined, reference, exportFormat)

            return
        }

        callback()
    }
///// endregion
//// endregion
//// region apply final HTML modifications/fixes
if (htmlAvailable && plugins.HTML)
    pluginInstances.push(new HTMLTransformation({
        hashAlgorithm: configuration.hashAlgorithm,
        htmlPlugin: plugins.HTML,
        files: configuration.files.html
    }))
//// endregion
//// region context replacements
for (const contextReplacement of module.replacements.context)
    pluginInstances.push(new ContextReplacementPlugin(...(
        contextReplacement.map((value: string): RegExp | string => {
            const evaluated: EvaluationResult<RegExp | string> =
                evaluate<RegExp | string>(
                    value, {scope: {configuration, metaImport: import.meta}}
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
//// endregion
//// region consolidate duplicated module requests
/*
    NOTE: Redundancies usually occur when symlinks aren't converted to their
    real paths since real paths can be de-duplicated by webpack but if two
    linked modules share the same transitive dependency webpack won't recognize
    them as same dependency.
*/
if (module.enforceDeduplication) {
    const absoluteContextPath: string = resolve(configuration.path.context)

    /**
     * Consolidates module requests into redundant package copies (nested
     * "node_modules" folders or outside the context) onto an equal version
     * found in a higher level location. Warns about different versions of the
     * same package otherwise.
     * @param result - Webpack resolve data to adapt.
     * @returns A promise resolving when the request has been processed.
     */
    const consolidator = async (
        result: WebpackExtendedResolveData
    ): Promise<void> => {
        const targetPath: string = result.createData.resource

        if (
            targetPath &&
            /((?:^|\/)node_modules\/.+)/.test(targetPath) &&
            (
                !targetPath.startsWith(absoluteContextPath) ||
                /((?:^|\/)node_modules\/.+){2}/.test(targetPath)
            ) &&
            isFileSync(targetPath)
        ) {
            const packageDescriptor: null | PackageDescriptor =
                await getClosestPackageDescriptor(targetPath)
            if (packageDescriptor) {
                let pathPrefixes: Array<string>
                let pathSuffix: string
                if (targetPath.startsWith(absoluteContextPath)) {
                    const matches: null | RegExpMatchArray =
                        targetPath.match(/((?:^|.*?\/)node_modules\/)/g)
                    if (matches === null)
                        return

                    pathPrefixes = Array.from(matches)
                    /*
                        Remove last one to avoid replacing with the already set
                        path.
                    */
                    pathPrefixes.pop()
                    let index = 0
                    for (const pathPrefix of pathPrefixes) {
                        if (index > 0)
                            pathPrefixes[index] = resolve(
                                pathPrefixes[index - 1], pathPrefix
                            )

                        index += 1
                    }

                    pathSuffix = targetPath.replace(
                        /(?:^|.*\/)node_modules\/(.+$)/, '$1'
                    )
                } else {
                    pathPrefixes = [
                        resolve(absoluteContextPath, 'node_modules')
                    ]
                    // Find longest common prefix.
                    let index = 0
                    while (
                        index < absoluteContextPath.length &&
                        absoluteContextPath.charAt(index) ===
                            targetPath.charAt(index)
                    )
                        index += 1

                    pathSuffix = targetPath
                        .substring(index)
                        .replace(/^.*\/node_modules\//, '')
                }

                let redundantRequest: null | RedundantRequest = null
                for (const pathPrefix of pathPrefixes) {
                    const alternateTargetPath: string =
                        resolve(pathPrefix, pathSuffix)

                    if (isFileSync(alternateTargetPath)) {
                        const otherPackageDescriptor: null | PackageDescriptor =
                            await getClosestPackageDescriptor(
                                alternateTargetPath
                            )
                        if (otherPackageDescriptor) {
                            if (
                                packageDescriptor.configuration.version ===
                                otherPackageDescriptor.configuration.version
                            ) {
                                void log.info(
                                    '\nConsolidate module request',
                                    `"${targetPath}" to`,
                                    `"${alternateTargetPath}".`
                                )
                                /*
                                    NOTE: Only overwriting
                                    "result.createData.resource" like
                                    implemented in
                                    "NormaleModuleReplacementPlugin" does
                                    not always work.
                                */
                                result.request =
                                result.createData.rawRequest =
                                result.createData.request =
                                result.createData.resource =
                                result.createData.userRequest =
                                    alternateTargetPath

                                return
                            }

                            redundantRequest = {
                                path: alternateTargetPath,
                                version:
                                    otherPackageDescriptor.configuration
                                        .version
                            }
                        }
                    }
                }

                if (redundantRequest)
                    void log.warn(
                        '\nIncluding different versions of same package',
                        `"${packageDescriptor.configuration.name}". Module`,
                        `"${targetPath}" (version`,
                        `${packageDescriptor.configuration.version}) has`,
                        `redundancies with "${redundantRequest.path}"`,
                        `(version ${redundantRequest.version}).`
                    )
            }
        }
    }

    pluginInstances.push({apply: (compiler: Compiler) => {
        compiler.hooks.normalModuleFactory.tap(
            'WebOptimizerModuleConsolidation',
            (nmf: ReturnType<Compiler['createNormalModuleFactory']>) => {
                nmf.hooks.afterResolve.tapPromise(
                    'WebOptimizerModuleConsolidation',
                    consolidator as
                        (result: WebpackResolveData) => Promise<void>
                )
            }
        )
    }})
}
//// endregion
/// endregion
/// region loader helper
/**
 * Determines whether given file path (without loaders) is located in ignored,
 * module or loader directories.
 * @param filePath - File path to check.
 * @returns Indicator.
 */
const isFilePathInDependencies = (filePath: string): boolean => {
    filePath = stripLoader(filePath)

    return isFilePathInLocation(
        filePath,
        configuration.path.ignore
            .concat(module.directoryNames, configuration.loader.directoryNames)
            .map((filePath: string): string =>
                resolve(configuration.path.context, filePath)
            )
            .filter((filePath: string): boolean =>
                !configuration.path.context.startsWith(filePath)
            )
    )
}
/*
    NOTE: Coverage has to be measured against the original source files
    instead of the generated test bundle (which additionally contains the
    webpack runtime, all bundled dependencies and the tests themselves).
    Therefore we instrument each source module before it gets bundled and let
    jest collect the resulting "__coverage__" global (jest itself does not
    instrument the bundle since it matches the test file pattern).
*/
if ([
    'test:coverage', 'test:coverage:report'
].includes(configuration.givenCommandLineArguments[2])) {
    const options: Mapping<unknown> =
        module.preprocessor.javaScript.options ??= {}
    // NOTE: "./**" would not match any (relative) file path.
    /**
     * Converts given path into a glob matching everything below it relative to
     * the context path.
     * @param path - Path to convert.
     * @returns Glob pattern.
     */
    const toGlob = (path: string): string => {
        const relativePath: string = relative(configuration.path.context, path)

        return relativePath ? `${relativePath}/**` : '**'
    }

    options.plugins = [
        /*
            NOTE: Has to come first to instrument the original (not yet
            transformed) source code.
        */
        [
            'babel-plugin-istanbul',
            {
                cwd: configuration.path.context,
                exclude: [
                    toGlob(configuration.path.source.test),
                    // NOTE: Test files living next to the sources.
                    '**/test{,s}/**',
                    '**/test{,-*}.{js,cjs,mjs,ts,tsx,jsx}',
                    '**/*{.,-}test.{js,cjs,mjs,ts,tsx,jsx}',
                    '**/__tests__/**',
                    '**/*.d.ts',
                    '**/.__*__.barrel.mjs',
                    '**/node_modules/**'
                ],
                include: [toGlob(configuration.path.source.base)]
            }
        ],
        ...(options.plugins as Array<unknown> | undefined ?? [])
    ]
}

const loader: Loader = {} as unknown as Loader

const scope = {
    ...UTILITY_SCOPE,
    configuration,
    isFilePathInDependencies,
    loader
}

/**
 * Evaluates given string expression against the loader scope or returns given
 * value as it is.
 * @param object - Expression to evaluate or value to return.
 * @param givenOptions - Evaluation options.
 * @param givenOptions.async - Indicates whether to evaluate asynchronously.
 * @param givenOptions.filePath - File path to provide in the evaluation
 * scope.
 * @param givenOptions.type - Type to provide in the evaluation scope.
 * @returns Evaluation result.
 */
const evaluateOrThrowError = <T = unknown>(
    object: unknown,
    givenOptions: {async?: boolean, filePath?: string; type?: string} = {}
): T => {
    const options =
        {async: false, filePath: configuration.path.context, ...givenOptions}
    if (typeof object === 'string')
        return evaluateOrThrowErrorBase<T>(
            object,
            {
                async: options.async,
                scope: {
                    filePath: options.filePath,
                    ...scope,
                    type: options.type
                }
            }
        )

    return object as T
}
/**
 * Creates a mapper function evaluating given values for given type.
 * @param type - Type to provide in the evaluation scope.
 * @param async - Indicates whether to evaluate asynchronously.
 * @returns Mapper function.
 */
const createEvaluateMapper = <T = unknown>(type: string, async = false) =>
    (value: unknown): T => evaluateOrThrowError<T>(value, {async, type})
/**
 * Evaluates given additional loader configuration into a webpack loader
 * configuration.
 * @param loaderConfiguration - Configuration to evaluate.
 * @returns Webpack loader configuration.
 */
const evaluateAdditionalLoaderConfiguration = (
    loaderConfiguration: AdditionalLoaderConfiguration
): WebpackLoaderConfiguration => ({
    exclude: (filePath: string): boolean => evaluateOrThrowError<boolean>(
        loaderConfiguration.exclude, {filePath}
    ),
    include:
        loaderConfiguration.include &&
        evaluateOrThrowError<WebpackLoaderIndicator>(
            loaderConfiguration.include
        ) ||
        configuration.path.source.base,
    test: new RegExp(evaluateOrThrowError(loaderConfiguration.test)),
    use: evaluateOrThrowError<Array<WebpackLoader> | WebpackLoader>(
        loaderConfiguration.use
    )
})

/**
 * Determines include paths consisting of given path and all module location
 * directory paths.
 * @param path - Path to include first.
 * @returns Normalized paths.
 */
const getIncludingPaths = (path: string): Array<string> =>
    normalizePaths([path].concat(module.locations.directoryPaths))

/**
 * Resolves given style module request for postcss imports. Prefers configured
 * module aliases and falls back to exported style paths of packages.
 * @param name - Module request to resolve.
 * @param context - Directory to resolve from.
 * @returns Resolved path or given name.
 */
const postCSSResolver = (name: string, context: string) => {
    for (const [source, target] of Object.entries(configuration.module.aliases))
        if (source.startsWith(name))
            return target
    return determineStyleExport(
        name, context, normalizePaths(module.directoryNames)
    ) ?? name
}
const cssUse: RuleSet = (await Promise.all(
    module.preprocessor.cascadingStyleSheet.additional.pre
        .map(createEvaluateMapper('css'))
))
    .concat(
        {loader: module.style.loader, options: module.style.options || {}},
        {
            loader: module.cascadingStyleSheet.loader,
            options: module.cascadingStyleSheet.options || {}
        },
        module.preprocessor.cascadingStyleSheet.loader ?
            {
                loader: module.preprocessor.cascadingStyleSheet.loader,
                options: extend(
                    true,
                    await optionalImport('postcss') ?
                        {postcssOptions: {
                            /*
                                NOTE: Some plugins like "postcss-import" are
                                not yet ported to postcss 8. Let the final
                                consumer decide which distribution suites most.
                            */
                            plugins: ([] as Array<PostcssTransformer>).concat(
                                postcssImport ?
                                    postcssImport(
                                        {
                                            root: configuration.path.context,
                                            resolve: postCSSResolver
                                        }
                                    ) as unknown as PostcssTransformer :
                                    [],
                                (await Promise.all(
                                    module.preprocessor
                                        .cascadingStyleSheet.additional.plugins
                                        .pre
                                        .map(createEvaluateMapper<
                                            Promise<PostcssTransformer>
                                        >('css.postcss', true))
                                )),
                                /*
                                    NOTE: Checking path doesn't work if fonts
                                    are referenced in libraries provided in
                                    another location than the project itself
                                    like the "node_modules" folder.
                                */
                                postcssFontpath ?
                                    postcssFontpath({
                                        checkPath: false,
                                        formats: [
                                            {ext: 'woff2', type: 'woff2'},
                                            {ext: 'woff', type: 'woff'}
                                        ]
                                    }) :
                                    [],
                                postcssURL ?
                                    postcssURL({url: 'rebase'}) as
                                        unknown as
                                        PostcssTransformer :
                                    [],
                                postcssSprites ?
                                    deferTransformer(postcssSprites({
                                        filterBy: (): Promise<void> =>
                                            configuration.files.compose.image ?
                                                Promise.resolve() :
                                                Promise.reject(new Error()),
                                        hooks: {
                                            onSaveSpritesheet: (
                                                image: Mapping<unknown>
                                            ): string =>
                                                join(
                                                    image.spritePath as string,
                                                    /*
                                                        NOTE: Both paths may
                                                        be functions
                                                        (resolved per asset)
                                                        so fall back to a
                                                        static name.
                                                    */
                                                    typeof configuration
                                                        .files.compose
                                                        .image ===
                                                        'string' &&
                                                    typeof configuration
                                                        .path.target.asset
                                                        .image === 'string' ?
                                                        relative(
                                                            configuration.path
                                                                .target.asset
                                                                .image,
                                                            configuration
                                                                .files.compose
                                                                .image
                                                        ) :
                                                        'sprite.png'
                                                ),
                                            /*
                                                Reset this token due to a
                                                sprite bug with
                                                "background-image" declaration
                                                which do not refer to an image
                                                (e.g. linear gradient instead).
                                            */
                                            onUpdateRule: (
                                                rule: PostcssNode,
                                                token: PostcssNode & {
                                                    text: string
                                                    value: string
                                                },
                                                image: Mapping<unknown>
                                            ) => {
                                                if (updateRule)
                                                    if (token.value.includes(
                                                        token.text
                                                    ))
                                                        updateRule(
                                                            rule, token, image
                                                        )
                                                    else
                                                        token.cloneAfter({
                                                            type: 'decl',
                                                            prop:
                                                                'background-' +
                                                                'image',
                                                            value: token.value
                                                        })
                                            }
                                        },
                                        stylesheetPath:
                                            configuration.path.source.asset
                                                .cascadingStyleSheet,
                                        spritePath:
                                            configuration.path.source.asset
                                                .image,
                                        ...configuration.imageSprite
                                    })) :
                                    [],
                                (await Promise.all(
                                    module.preprocessor
                                        .cascadingStyleSheet.additional.plugins
                                        .post.map(createEvaluateMapper<
                                            Promise<PostcssTransformer>
                                        >('css.postcss'))
                                )),
                                (module.optimizer.cssnano && postcssCSSnano) ?
                                    postcssCSSnano(
                                        await normalizeCSSnanoOptions(
                                            module.optimizer.cssnano
                                        ) as Parameters<
                                            typeof postcssCSSnano
                                        >[0]
                                    ) as unknown as PostcssTransformer :
                                    []
                            )
                        }} :
                        {},
                    module.preprocessor.cascadingStyleSheet.options || {}
                )} :
            [],
        (await Promise.all(
            module.preprocessor.cascadingStyleSheet.additional.post
                .map(createEvaluateMapper('css'))
        ))
    ) as RuleSet
/*
    An even number of ejs compile steps results in plain html (instead of a
    template function) which we have to parse and extract afterward.
*/
const ejsResultsInHTML = !((
    isPlainObject(module.preprocessor.html.options) ?
        module.preprocessor.html.options as EJSLoaderConfiguration :
        {compileSteps: 2}
).compileSteps % 2)

const genericLoader: GenericLoader = {
    // Convert to compatible native web types.
    // region generic template
    ejs: {
        exclude: (filePath: string): boolean =>
            normalizePaths(
                configuration.files.html
                    .concat(configuration.files.defaultHTML)
                    .map((htmlConfiguration: HTMLConfiguration): string =>
                        htmlConfiguration.template.filePath
                    )
            ).includes(filePath) ||
            (module.preprocessor.ejs.exclude === null) ?
                false :
                evaluateOrThrowError<boolean>(
                    module.preprocessor.ejs.exclude, {filePath}
                ),
        include: getIncludingPaths(configuration.path.source.asset.template),
        test: /^(?!.+\.html\.ejs$).+\.ejs$/i,
        use: (await Promise.all(
            module.preprocessor.ejs.additional.pre
                .map(createEvaluateMapper('ejs'))
        ))
            .concat(
                {
                    loader: module.preprocessor.ejs.loader,
                    options: extend(
                        true,
                        module.preprocessor.ejs.options || {},
                        {compress: {html: false}}
                    )
                },
                (await Promise.all(
                    module.preprocessor.ejs.additional.post.map(
                        createEvaluateMapper('ejs')
                    )
                ))
            ) as RuleSet
    },
    // endregion
    // region script
    script: {
        exclude: (filePath: string): boolean =>
            evaluateOrThrowError<boolean>(
                module.preprocessor.javaScript.exclude,
                {filePath, type: 'script'}
            ),
        include: (filePath: string): boolean => {
            const result: unknown = evaluateOrThrowError(
                module.preprocessor.javaScript.include,
                {filePath, type: 'script'}
            )
            if ([null, undefined].includes(result as null)) {
                for (const includePath of getIncludingPaths(
                    configuration.path.source.asset.javaScript
                ))
                    if (filePath.startsWith(includePath))
                        return true

                return false
            }

            return Boolean(result)
        },
        test: new RegExp(
            module.preprocessor.javaScript.regularExpression, 'i'
        ),
        use: (await Promise.all(
            module.preprocessor.javaScript.additional.pre
                .map(createEvaluateMapper('script'))
        ))
            .concat(
                {
                    loader: module.preprocessor.javaScript.loader,
                    options: module.preprocessor.javaScript.options || {}
                },
                (await Promise.all(
                    module.preprocessor.javaScript.additional.post
                        .map(createEvaluateMapper('script'))
                ))
            ) as RuleSet
    },
    // endregion
    // region HTML template
    html: {
        // NOTE: This is only for the main entry template.
        main: {
            test: new RegExp(
                '^' +
                escapeRegularExpressions(
                    configuration.files.defaultHTML.template.filePath
                ) +
                '(?:\\?.*)?$'
            ),
            use: configuration.files.defaultHTML.template.use
        },
        ejs: {
            exclude:
                (filePath: string): boolean => normalizePaths(
                    configuration.files.html
                        .concat(configuration.files.defaultHTML)
                        .map((htmlConfiguration: HTMLConfiguration): string =>
                            htmlConfiguration.template.filePath
                        )
                ).includes(filePath) ||
                ((module.preprocessor.html.exclude === null) ?
                    false :
                    evaluateOrThrowError<boolean>(
                        module.preprocessor.html.exclude,
                        {filePath, type: 'html.ejs'}
                    )
                ),
            include: configuration.path.source.asset.template,
            test: /\.html\.ejs(?:\?.*)?$/i,
            // Exports the resulting html as string.
            ...(ejsResultsInHTML ? {type: 'asset/source'} : {}),
            use: (await Promise.all(
                module.preprocessor.html.additional.pre
                    .map(createEvaluateMapper<Promise<RuleSetItem>>(
                        'html.ejs'
                    ))
            ))
                .concat(
                    /*
                        We might need to evaluate ejs before we are able to
                        parse html beforehand. If not we parse it as html
                        directly.
                    */
                    ejsResultsInHTML ?
                        [
                            {loader: 'extract-loader'},
                            {
                                loader: module.html.loader,
                                options: module.html.options || {}
                            }
                        ] :
                        [],
                    {
                        loader: module.preprocessor.html.loader,
                        options: module.preprocessor.html.options || {}
                    },
                    (await Promise.all(
                        module.preprocessor.html.additional.post
                            .map(createEvaluateMapper<Promise<RuleSetItem>>(
                                'html.ejs'
                            ))
                    ))
                )
        },
        html: {
            exclude: (filePath: string): boolean =>
                normalizePaths(
                    configuration.files.html
                        .concat(configuration.files.defaultHTML)
                        .map((htmlConfiguration: HTMLConfiguration): string =>
                            htmlConfiguration.template.filePath
                        )
                ).includes(filePath) ||
                (
                    (module.html.exclude === null) ?
                        true :
                        evaluateOrThrowError<boolean>(module.html.exclude,
                            {filePath, type: 'html'}
                        )
                ),
            generator: {
                filename: join(
                    relative(
                        configuration.path.target.base,
                        configuration.path.target.asset.template
                    ),
                    `[name][ext]?${configuration.hashAlgorithm}=[contenthash]`
                )
            },
            include: configuration.path.source.asset.template,
            test: /\.html(?:\?.*)?$/i,
            // Emits the extracted html file and exports its url.
            type: 'asset/resource',
            use: (await Promise.all(
                module.html.additional.pre
                    .map(createEvaluateMapper('html'))
            ))
                .concat(
                    {
                        loader: 'extract-loader',
                        options: {
                            outputDirectory: relative(
                                configuration.path.target.base,
                                configuration.path.target.asset.template
                            )
                        }
                    },
                    {
                        loader: module.html.loader,
                        options: module.html.options || {}
                    },
                    (await Promise.all(
                        module.html.additional.post.map(
                            createEvaluateMapper('html')
                        )
                    ))
                ) as RuleSet
        }
    },
    // endregion
    // Load dependencies.
    // region style
    style: {
        exclude: (filePath: string): boolean =>
            (module.cascadingStyleSheet.exclude === null) ?
                isFilePathInDependencies(filePath) :
                evaluateOrThrowError<boolean>(
                    module.cascadingStyleSheet.exclude,
                    {filePath, type: 'style'}
                ),
        include: (filePath: string): boolean => {
            const result: unknown = evaluateOrThrowError(
                module.cascadingStyleSheet.include, {filePath, type: 'style'}
            )
            if ([null, undefined].includes(result as null)) {
                for (const includePath of getIncludingPaths(
                    configuration.path.source.asset.cascadingStyleSheet
                ))
                    if (filePath.startsWith(includePath))
                        return true

                return false
            }

            return Boolean(result)
        },
        test: /\.s?css(?:\?.*)?$/i,
        use: cssUse
    },
    // endregion
    // Optimize loaded assets.
    // region font
    font: {
        eot: {
            exclude: (filePath: string): boolean =>
                (module.optimizer.font.eot.exclude === null) ?
                    false :
                    evaluateOrThrowError<boolean>(
                        module.optimizer.font.eot.exclude,
                        {filePath, type: 'font.eot'}
                    ),
            generator: {
                filename:
                    join(
                        relative(
                            configuration.path.target.base,
                            configuration.path.target.asset.font
                        ),
                        '[name][ext]'
                    ) +
                    `?${configuration.hashAlgorithm}=[contenthash]`
            },
            test: /\.eot(?:\?.*)?$/i,
            type: 'asset/resource',
            parser: {
                dataUrlCondition: {
                    maxSize:
                        configuration.inPlace.otherMaximumFileSizeLimitInByte
                }
            },
            use: (await Promise.all(
                module.optimizer.font.eot.loader.map(
                    createEvaluateMapper<Promise<RuleSetItem>>('font.eot')
                )
            ))
        },
        svg: {
            exclude: (filePath: string): boolean =>
                (module.optimizer.font.svg.exclude === null) ?
                    false :
                    evaluateOrThrowError<boolean>(
                        module.optimizer.font.svg.exclude,
                        {filePath, type: 'svg'}
                    ),
            include: configuration.path.source.asset.font,
            generator: {
                filename:
                    join(
                        relative(
                            configuration.path.target.base,
                            configuration.path.target.asset.font
                        ),
                        '[name][ext]'
                    ) +
                    `?${configuration.hashAlgorithm}=[contenthash]`
            },
            mimetype: 'image/svg+xml',
            parser: {
                dataUrlCondition: {
                    maxSize:
                        configuration.inPlace.otherMaximumFileSizeLimitInByte
                }
            },
            test: /\.svg(?:\?.*)?$/i,
            type: 'asset/resource',
            use: (await Promise.all(
                module.optimizer.font.svg.loader.map(
                    createEvaluateMapper<Promise<RuleSetItem>>('font.svg')
                )
            ))
        },
        ttf: {
            exclude: (filePath: string): boolean =>
                (module.optimizer.font.ttf.exclude === null) ?
                    false :
                    evaluateOrThrowError<boolean>(
                        module.optimizer.font.ttf.exclude,
                        {filePath, type: 'ttf'}
                    ),
            generator: {
                filename:
                    join(
                        relative(
                            configuration.path.target.base,
                            configuration.path.target.asset.font
                        ),
                        '[name][ext]'
                    ) +
                    `?${configuration.hashAlgorithm}=[contenthash]`
            },
            test: /\.ttf(?:\?.*)?$/i,
            type: 'asset/resource',
            mimetype: 'application/octet-stream',
            parser: {
                dataUrlCondition: {
                    maxSize:
                        configuration.inPlace.otherMaximumFileSizeLimitInByte
                }
            },
            use: (await Promise.all(
                module.optimizer.font.ttf.loader.map(
                    createEvaluateMapper<Promise<RuleSetItem>>('font.ttf')
                )
            ))
        },
        woff: {
            exclude: (filePath: string): boolean =>
                (module.optimizer.font.woff.exclude === null) ?
                    false :
                    evaluateOrThrowError<boolean>(
                        module.optimizer.font.woff.exclude,
                        {filePath, type: 'woff'}
                    ),
            generator: {
                filename:
                    join(
                        relative(
                            configuration.path.target.base,
                            configuration.path.target.asset.font
                        ),
                        '[name][ext]'
                    ) +
                    `?${configuration.hashAlgorithm}=[contenthash]`
            },
            test: /\.woff2?(?:\?.*)?$/i,
            type: 'asset/resource',
            parser: {
                dataUrlCondition: {
                    maxSize:
                        configuration.inPlace.otherMaximumFileSizeLimitInByte
                }
            },
            use: (await Promise.all(
                module.optimizer.font.woff.loader.map(
                    createEvaluateMapper<Promise<RuleSetItem>>('font.woff')
                )
            ))
        }
    },
    // endregion
    // region image
    image: {
        exclude: (filePath: string): boolean =>
            (module.optimizer.image.exclude === null) ?
                isFilePathInDependencies(filePath) :
                evaluateOrThrowError<boolean>(
                    module.optimizer.image.exclude, {filePath, type: 'image'}
                ),
        generator: {
            filename:
                typeof configuration.path.target.asset.image === 'string' ?
                    join(
                        relative(
                            configuration.path.target.base,
                            configuration.path.target.asset.image
                        ),
                        '[name][ext]'
                    ) +
                    `?${configuration.hashAlgorithm}=[contenthash]` :
                    configuration.path.target.asset.image
        },
        include: configuration.path.source.asset.image,
        test: /\.(?:gif|ico|jpg|png|svg)(?:\?.*)?$/i,
        type: 'asset/resource',
        parser: {
            dataUrlCondition: {
                maxSize: configuration.inPlace.otherMaximumFileSizeLimitInByte
            }
        },
        use: (await Promise.all(module.optimizer.image.loader.map(
            createEvaluateMapper<Promise<RuleSetItem>>('image')
        )))
    },
    // endregion
    // region data
    data: {
        exclude: (filePath: string): boolean => {
            if (typeof filePath !== 'string')
                return false

            return configuration.extensions.file.internal.includes(
                extname(stripLoader(filePath))
            ) ||
            (
                (module.optimizer.data.exclude === null) ?
                    isFilePathInDependencies(filePath) :
                    evaluateOrThrowError<boolean>(
                        module.optimizer.data.exclude, {filePath, type: 'data'}
                    )
            )
        },
        generator: {
            filename:
                join(
                    relative(
                        configuration.path.target.base,
                        configuration.path.target.asset.data
                    ),
                    '[name][ext]'
                ) +
                `?${configuration.hashAlgorithm}=[contenthash]`
        },
        test: /.+/,
        type: 'asset/resource',
        parser: {
            dataUrlCondition: {
                maxSize: configuration.inPlace.otherMaximumFileSizeLimitInByte
            }
        },
        use: (await Promise.all(module.optimizer.data.loader.map(
            createEvaluateMapper<Promise<RuleSetItem>>('data')
        )))
    }
    // endregion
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
    "sideEffects: true" (see the corresponding module rule below). Otherwise a
    consuming package declaring "sideEffects": false (e.g. a test bundle whose
    exports are never imported) would have its bundled modules tree-shaken away
    completely - resulting for example in a test bundle without any registered
    test.

    NOTE: This applies to every command which runs the test bundle through
    jest (with or without coverage instrumentation) - otherwise for example
    "test:coverage" fails with "Cannot add a test after tests have started
    running".
*/
const isJestTestRun: boolean = [
    'test', 'test:coverage', 'test:coverage:report'
].includes(configuration.givenCommandLineArguments[2])
const generatedBarrelModuleFilePaths: Array<string> = []
const barrelledModuleFilePaths: Array<string> = []
const normalizedEntryInjection: Mapping<Array<string>> = {}
for (const [chunkName, moduleIDs] of Object.entries(
    configuration.injection.entry.normalized
))
    if (
        isJestTestRun &&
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
                        specifier.startsWith('.') || specifier.startsWith('/') ?
                            specifier :
                            `./${specifier}`

                    barrelledModuleFilePaths.push(resolve(
                        configuration.path.context, relativeOrAbsoluteSpecifier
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

if (generatedBarrelModuleFilePaths.length)
    pluginInstances.push({apply: (compiler: Compiler): void => {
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
        entry: normalizedEntryInjection,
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
                /*
                    Force the generated barrel entry modules and every module
                    they bundle to be treated as side-effectful so a consuming
                    package declaring "sideEffects": false does not get them
                    tree-shaken away (which would empty e.g. a test bundle).
                */
                (
                    generatedBarrelModuleFilePaths.length ?
                        [{
                            include: generatedBarrelModuleFilePaths.concat(
                                barrelledModuleFilePaths
                            ),
                            sideEffects: true
                        }] as Array<RuleSetRule> :
                        []
                ).concat(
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
                    isJestTestRun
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
