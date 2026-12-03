// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/optionalImports */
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
import type {AnyFunction, Mapping, PlainObject} from 'clientnode'
import type {Transformer as PostcssTransformer} from 'postcss'
import type PostcssNode from 'postcss/lib/node'

import type {WebpackPlugin, WebpackPlugins} from '../type'

import {optionalImport} from 'clientnode'

import {log} from './log'
// endregion
export const postcssCSSnano = (
    await optionalImport<typeof import('cssnano')>('cssnano')
)?.default
export const postcssFontpath =
    (await optionalImport<typeof import('postcss-fontpath')>(
        'postcss-fontpath'
    ))?.default
export const postcssImport =
    (await optionalImport<{default: typeof import('postcss-import')}>(
        'postcss-import'
    ))?.default
export const postcssSprites =
    (await optionalImport<typeof import('postcss-sprites')>(
        'postcss-sprites'
    ))?.default

export type UpdateRule = (
    _node: PostcssNode, _token: PostcssNode, _image: Mapping<unknown>
) => void
export const updateRule: undefined | UpdateRule =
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
export const deferTransformer = (
    transformer: PostcssTransformer
): PostcssTransformer =>
    ({
        postcssPlugin: transformer.postcssPlugin,
        OnceExit: (
            root: Parameters<PostcssTransformer>[0],
            {result}: {result: Parameters<PostcssTransformer>[1]}
        ): ReturnType<PostcssTransformer> => transformer(root, result)
    }) as unknown as PostcssTransformer

export const postcssURL =
    (await optionalImport<{default: typeof import('postcss-url')}>(
        'postcss-url'
    ))?.default
/**
 * Resolves a preset name (e.g. "default", "lite" or "advanced") given as
 * "preset" option into the corresponding preset function exported by cssnano
 * since configurations given as JSON can not reference functions directly.
 * @param options - Options for cssnano to normalize.
 * @returns A promise resolving to the normalized options.
 */
export const normalizeCSSnanoOptions = async (
    options: PlainObject
): Promise<Mapping<unknown>> => {
    if (typeof options.preset !== 'string')
        return options

    const preset = (await optionalImport<{default?: AnyFunction}>(
        `cssnano/presets/${options.preset}`
    ))?.default
    if (!preset)
        throw new Error(`Unknown cssnano preset "${options.preset}" given.`)

    return {...options, preset}
}
export const PLUGIN_NAME_RESOURCE_MAPPING: Mapping = {
    Favicon: 'favicons-webpack-plugin',
    HTML: 'html-webpack-plugin',
    MiniCSSExtract: 'mini-css-extract-plugin',
    Minimizer: 'minimizer-webpack-plugin',
    offline: 'workbox-webpack-plugin'
}
/**
 * Loads all available optional webpack plugins.
 * @param mapping - Maps plugin names to their module specifiers.
 * @returns A promise resolving to all loaded plugins.
 */
export const loadPlugins = async (
    mapping: Mapping = PLUGIN_NAME_RESOURCE_MAPPING
): Promise<WebpackPlugins> => {
    const plugins: WebpackPlugins = {}

    for (const [name, alias] of Object.entries(mapping)) {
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

    return plugins
}
