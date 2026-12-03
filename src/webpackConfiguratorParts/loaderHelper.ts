// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/loaderHelper */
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

import type {
    AdditionalLoaderConfiguration,
    Loader,
    ResolvedConfiguration,
    WebpackLoader,
    WebpackLoaderConfiguration,
    WebpackLoaderIndicator
} from '../type'

import {
    evaluateOrThrowError as evaluateOrThrowErrorBase, UTILITY_SCOPE
} from 'clientnode'
import {relative, resolve} from 'path'

import {
    determineStyleExport,
    isFilePathInLocation,
    normalizePaths,
    stripLoader
} from '../helper'
// endregion
export const COVERAGE_COMMANDS = ['test:coverage', 'test:coverage:report']
/*
    NOTE: Coverage has to be measured against the original source files
    instead of the generated test bundle (which additionally contains the
    webpack runtime, all bundled dependencies and the tests themselves).
    Therefore we instrument each source module before it gets bundled and let
    jest collect the resulting "__coverage__" global (jest itself does not
    instrument the bundle since it matches the test file pattern).
*/
/**
 * Adds source file instrumentation to the javaScript preprocessor options
 * when running a coverage command.
 * @param configuration - Configuration to adapt.
 * @returns A boolean indicating whether instrumentation has been added.
 */
export const applyCoverageInstrumentation = (
    configuration: ResolvedConfiguration
): boolean => {
    if (!COVERAGE_COMMANDS.includes(
        configuration.givenCommandLineArguments[2]
    ))
        return false

    const {module} = configuration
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

    return true
}
/**
 * Creates helper functions to evaluate and configure loaders.
 * @param configuration - Configuration to derive loader configurations from.
 * @param loader - Loader configurations to provide in evaluation scopes.
 * @returns Created helper functions and the evaluation scope.
 */
export const createLoaderHelper = (
    configuration: ResolvedConfiguration, loader: Loader
) => {
    const {module} = configuration

    /**
     * Determines whether given file path (without loaders) is located in
     * ignored, module or loader directories.
     * @param filePath - File path to check.
     * @returns Indicator.
     */
    const isFilePathInDependencies = (filePath: string): boolean => {
        filePath = stripLoader(filePath)

        return isFilePathInLocation(
            filePath,
            configuration.path.ignore
                .concat(
                    module.directoryNames, configuration.loader.directoryNames
                )
                .map((filePath: string): string =>
                    resolve(configuration.path.context, filePath)
                )
                .filter((filePath: string): boolean =>
                    !configuration.path.context.startsWith(filePath)
                )
        )
    }

    const scope = {
        ...UTILITY_SCOPE,
        configuration,
        isFilePathInDependencies,
        loader
    }

    /**
     * Evaluates given string expression against the loader scope or returns
     * given value as it is.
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
        const options = {
            async: false, filePath: configuration.path.context, ...givenOptions
        }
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
     * Resolves given style module request for postcss imports. Prefers
     * configured module aliases and falls back to exported style paths of
     * packages.
     * @param name - Module request to resolve.
     * @param context - Directory to resolve from.
     * @returns Resolved path or given name.
     */
    const postCSSResolver = (name: string, context: string) => {
        for (const [source, target] of Object.entries(
            configuration.module.aliases
        ))
            if (source.startsWith(name))
                return target
        return determineStyleExport(
            name, context, normalizePaths(module.directoryNames)
        ) ?? name
    }

    return {
        createEvaluateMapper,
        evaluateAdditionalLoaderConfiguration,
        evaluateOrThrowError,
        getIncludingPaths,
        isFilePathInDependencies,
        postCSSResolver,
        scope
    }
}
export type LoaderHelper = ReturnType<typeof createLoaderHelper>
