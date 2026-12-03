// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/assetLoaders */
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
    GenericLoader, ResolvedConfiguration, RuleSetItem
} from '../type'
import type {LoaderHelper} from './loaderHelper'

import {extname, join, relative} from 'path'

import {stripLoader} from '../helper'
// endregion
/**
 * Creates the font loader configurations.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created loader configuration.
 */
export const createFontLoaders = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<GenericLoader['font']> => {
    const {module} = configuration
    const {createEvaluateMapper, evaluateOrThrowError} = helper

    return {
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
    }
}
/**
 * Creates the image loader configuration.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created loader configuration.
 */
export const createImageLoader = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<GenericLoader['image']> => {
    const {module} = configuration
    const {
        createEvaluateMapper,
        evaluateOrThrowError,
        isFilePathInDependencies
    } = helper

    return {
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
    }
}
/**
 * Creates the data loader configuration.
 * @param configuration - Configuration to derive loaders from.
 * @param helper - Loader helper functions.
 * @returns A promise resolving to the created loader configuration.
 */
export const createDataLoader = async (
    configuration: ResolvedConfiguration, helper: LoaderHelper
): Promise<GenericLoader['data']> => {
    const {module} = configuration
    const {
        createEvaluateMapper,
        evaluateOrThrowError,
        isFilePathInDependencies
    } = helper

    return {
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
}
