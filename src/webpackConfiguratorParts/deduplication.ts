// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/deduplication */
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

import type {
    PackageDescriptor,
    RedundantRequest,
    WebpackExtendedResolveData,
    WebpackResolveData
} from '../type'

import {isFileSync} from 'clientnode'
import {resolve} from 'path'

import {getClosestPackageDescriptor} from '../helper'
import {log} from './log'
// endregion
/*
    NOTE: Redundancies usually occur when symlinks aren't converted to their
    real paths since real paths can be de-duplicated by webpack but if two
    linked modules share the same transitive dependency webpack won't
    recognize them as same dependency.
*/
/**
 * Creates a consolidator for webpack resolve data.
 * @param context - Context path to consolidate module requests in.
 * @returns Created consolidator.
 */
export const createModuleConsolidator = (
    context: string
): ((result: WebpackExtendedResolveData) => Promise<void>) => {
    const absoluteContextPath: string = resolve(context)

    /**
     * Consolidates module requests into redundant package copies (nested
     * "node_modules" folders or outside the context) onto an equal version
     * found in a higher level location. Warns about different versions of the
     * same package otherwise.
     * @param result - Webpack resolve data to adapt.
     * @returns A promise resolving when the request has been processed.
     */
    return async (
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
}
/**
 * Creates a plugin consolidating duplicated module requests.
 * @param context - Context path to consolidate module requests in.
 * @returns Created plugin.
 */
export const createModuleConsolidationPlugin = (
    context: string
): WebpackPluginInstance => {
    const consolidator = createModuleConsolidator(context)

    return {apply: (compiler: Compiler) => {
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
    }}
}
