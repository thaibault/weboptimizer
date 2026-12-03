// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/styleLoaders */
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
import type PostcssNode from 'postcss/lib/node'

import type {GenericLoader, ResolvedConfiguration, RuleSet} from '../type'
import type {LoaderHelper} from './loaderHelper'

import {extend, optionalImport} from 'clientnode'
import {join, relative} from 'path'

import {
    deferTransformer,
    normalizeCSSnanoOptions,
    postcssCSSnano,
    postcssFontpath,
    postcssImport,
    postcssSprites,
    postcssURL,
    updateRule
} from './optionalImports'
// endregion
/**
 * Creates the postcss plugins to process cascading style sheets with.
 *
 * NOTE: Some plugins like "postcss-import" are not yet ported to postcss 8.
 * Let the final consumer decide which distribution suites most.
 * @param configuration - Configuration to derive plugins from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created plugins.
 */
export const createPostcssPlugins = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<Array<PostcssTransformer>> => {
    const {module} = configuration
    const {createEvaluateMapper, postCSSResolver} = helper

    return ([] as Array<PostcssTransformer>).concat(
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
                await normalizeCSSnanoOptions(module.optimizer.cssnano)
            ) as unknown as PostcssTransformer :
            []
    )
}
/**
 * Creates the loader chain for cascading style sheets.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created loader chain.
 */
export const createStyleUse = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<RuleSet> => {
    const {module} = configuration
    const {createEvaluateMapper} = helper

    return (await Promise.all(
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
                                plugins: await createPostcssPlugins(
                                    configuration, helper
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
}
/**
 * Creates the style loader configuration.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @param cssUse - Loader chain for cascading style sheets.
 * @returns The created loader configuration.
 */
export const createStyleLoader = (
    configuration: ResolvedConfiguration, helper: LoaderHelper, cssUse: RuleSet
): GenericLoader['style'] => {
    const {module} = configuration
    const {
        evaluateOrThrowError,
        getIncludingPaths,
        isFilePathInDependencies
    } = helper

    return {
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
    }
}
