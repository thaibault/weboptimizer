// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/externals */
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
import type {Mapping} from 'clientnode'
import type {ExternalItemFunctionData} from 'webpack'

import type {ResolvedConfiguration} from '../type'

import {convertToValidVariableName, extend, isObject} from 'clientnode'
import {relative} from 'path'

import {determineExternalRequest, determineModuleFilePath} from '../helper'
// endregion
/**
 * Callback to report the external reference of a request to.
 * @param error - Error occurred during determination.
 * @param result - External reference or nothing if the request should be
 * bundled.
 * @param type - External type (export format).
 */
export type ImplicitExternalsCallback = (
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
/**
 * Determines externals implicitly.
 * @param data - Request data given by webpack.
 * @param callback - Callback to report the result to.
 */
export type ImplicitExternalsHandler = (
    data: ExternalItemFunctionData, callback: ImplicitExternalsCallback
) => void
/**
 * Creates a webpack externals handler marking modules as external.
 * We only want to process modules from local context in library mode,
 * since a concrete project using this library should combine all assets
 * (and de-duplicate them) for optimal bundling results.
 * NOTE: Only native JavaScript and json modules will be marked as
 * external dependency.
 * @param configuration - Configuration to determine externals with.
 * @returns Created handler.
 */
export const createImplicitExternalsHandler = (
    configuration: ResolvedConfiguration
): ImplicitExternalsHandler => {
    const {module} = configuration

    return (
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
}
