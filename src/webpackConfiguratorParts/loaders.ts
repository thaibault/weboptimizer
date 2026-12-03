// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/loaders */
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
import type {LoaderConfiguration as EJSLoaderConfiguration} from '../ejsLoader'
import type {
    GenericLoader,
    HTMLConfiguration,
    ResolvedConfiguration,
    RuleSet,
    RuleSetItem
} from '../type'
import type {LoaderHelper} from './loaderHelper'

import {escapeRegularExpressions, extend, isPlainObject} from 'clientnode'
import {join, relative} from 'path'

import {normalizePaths} from '../helper'
// endregion
/**
 * Creates the generic template loader configuration.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created loader configuration.
 */
export const createTemplateLoader = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<GenericLoader['ejs']> => {
    const {module} = configuration
    const {
        createEvaluateMapper,
        evaluateOrThrowError,
        getIncludingPaths
    } = helper

    return {
        exclude: (filePath: string): boolean =>
            normalizePaths(
                configuration.files.html
                    .concat(configuration.files.defaultHTML)
                    .map((htmlConfiguration: HTMLConfiguration): string =>
                        htmlConfiguration.template.filePath
                    )
            ).includes(filePath) ||
            (
                (module.preprocessor.ejs.exclude === null) ?
                    false :
                    evaluateOrThrowError<boolean>(
                        module.preprocessor.ejs.exclude, {filePath}
                    )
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
    }
}
/**
 * Creates the script loader configuration.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created loader configuration.
 */
export const createScriptLoader = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<GenericLoader['script']> => {
    const {module} = configuration
    const {
        createEvaluateMapper,
        evaluateOrThrowError,
        getIncludingPaths
    } = helper

    return {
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
    }
}
/**
 * Creates the HTML template loader configurations.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created loader configuration.
 */
export const createHTMLLoaders = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<GenericLoader['html']> => {
    const {module} = configuration
    const {createEvaluateMapper, evaluateOrThrowError} = helper
    /*
        An even number of ejs compile steps results in plain html (instead of a
        template function) which we have to parse and extract afterward.
    */
    const ejsResultsInHTML = !((
        isPlainObject(module.preprocessor.html.options) ?
            module.preprocessor.html.options as EJSLoaderConfiguration :
            {compileSteps: 2}
    ).compileSteps % 2)

    return {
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
    }
}
