#!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module weboptimizer */
'use strict'
/* !
    region header
    [Project page](https://tsickert.com/webOptimizer)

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
    File,
    Mapping,
    PlainObject,
    PositiveEvaluationResult,
    ProcedureFunction,
    ProcessCloseCallback,
    ProcessCloseReason,
    ProcessError,
    ProcessErrorCallback,
    ProcessHandler
} from 'clientnode'
import type {
    ChildProcess, CommonSpawnOptions, ExecOptions
} from 'child_process'

import type {
    Command,
    CommandLineArguments,
    GivenInjection,
    ResolvedBuildConfiguration,
    ResolvedBuildConfigurationItem,
    ResolvedConfiguration
} from './type'

import {
    exec as execChildProcess, spawn as spawnChildProcess
} from 'child_process'
import {
    CLOSE_EVENT_NAMES,
    copyDirectoryRecursiveSync,
    copyFileSync,
    evaluate,
    getProcessCloseHandler,
    handleChildProcess,
    importFilesystemAPI,
    isDirectory,
    isDirectorySync,
    isFile,
    isFileSync,
    isPlainObject,
    Logger,
    MAXIMAL_NUMBER_OF_ITERATIONS,
    NOOP,
    parseEncodedObject,
    walkDirectoryRecursively
} from 'clientnode'
import {chmodSync, rmSync as removeSync, unlinkSync} from 'fs'
import {rm as remove, writeFile, unlink} from 'fs/promises'
import globAll from 'glob-all'
const {sync: globAllSync} = globAll as
    unknown as
    {sync: (expression: Array<string>) => Array<string>}
import path, {delimiter, join, resolve} from 'path'

import {load as loadConfiguration} from './configurator'
import {
    determineAssetType,
    determineModuleFilePath,
    determineModuleLocations,
    isFilePathInLocation,
    renderFilePathTemplate,
    resolveBuildConfigurationFilePaths,
    stripLoader
} from './helper'
// endregion
export const log = new Logger({name: 'weboptimizer'})

Logger.configureAllInstances({
    level: ['debug', 'development'].includes(process.env.NODE_ENV ?? '') ?
        'debug' :
        'warn'
})
// NOTE: Environment variables can only be strings.
process.env.UV_THREADPOOL_SIZE = '128'

// Wait until optional filesystem modules have been loaded.
await importFilesystemAPI()

/**
 * Main entry point.
 * @param context - Location from where to build current application.
 * @param currentWorkingDirectory - Current working directory to use as
 * reference.
 * @param commandLineArguments - Arguments to take into account.
 * @param webOptimizerPath - Current optimizer context path.
 * @param environment - Environment variables to take into account.
 * @returns Nothing.
 */
const main = async (
    context?: string,
    currentWorkingDirectory: string = process.cwd(),
    commandLineArguments: Array<string> = process.argv,
    webOptimizerPath: string = resolve(import.meta.dirname, '..'),
    /*
        NOTE: We have to avoid that some pre-processor removes this
        assignment.
    */
    environment: NodeJS.ProcessEnv = eval('process.env') as NodeJS.ProcessEnv
): Promise<() => void> => {
    /*
        NOTE: Take project specific binaries and current weboptimizer's own
        dependencies into account. Package managers may not hoist the latter
        (e.g. "webpack-cli") into the project's "node_modules" folder.
    */
    const binaryPaths: Array<string> =
        environment.PATH ? environment.PATH.split(delimiter) : []
    for (const binaryPath of [
        'node_modules/.bin', join(webOptimizerPath, 'node_modules/.bin')
    ])
        if (!binaryPaths.includes(binaryPath))
            binaryPaths.push(binaryPath)
    environment.PATH = binaryPaths.join(delimiter)

    const configuration: ResolvedConfiguration = await loadConfiguration(
        context,
        currentWorkingDirectory,
        commandLineArguments,
        webOptimizerPath,
        environment
    )

    let clear: () => void = NOOP() as () => void

    try {
        // region controller
        const processOptions: ExecOptions = {
            cwd: configuration.path.context,
            env: environment
        }
        const childProcessOptions: CommonSpawnOptions = {
            shell: true,
            stdio: 'inherit',
            ...processOptions
        }
        const childProcesses: Array<ChildProcess> = []
        const processPromises: Array<Promise<ProcessCloseReason>> = []
        const possibleArguments: Array<string> = [
            'build',
            'build:types',
            'check:types',
            'clear',
            'document',
            'lint',
            'preinstall',
            'serve',
            'test',
            'test:browser',
            'test:coverage',
            'test:coverage:report',
            'watch'
        ]
        const closeEventHandlers: Array<AnyFunction> = []
        if (configuration.givenCommandLineArguments.length > 2) {
            // region temporary save dynamically given configurations
            // NOTE: We need a copy of given arguments array.
            const dynamicConfiguration: PlainObject = {
                givenCommandLineArguments:
                    configuration.givenCommandLineArguments.slice()
            }
            if (
                configuration.givenCommandLineArguments.length > 3 &&
                parseEncodedObject(
                    configuration.givenCommandLineArguments[
                        configuration.givenCommandLineArguments.length - 1
                    ],
                    configuration as unknown as Mapping<unknown>,
                    'configuration'
                )
            )
                configuration.givenCommandLineArguments.pop()

            let count = 0
            let filePath: string = resolve(
                configuration.path.context,
                `.dynamicConfiguration-${String(count)}.json`
            )
            for (
                ;
                count < MAXIMAL_NUMBER_OF_ITERATIONS.value;
                count++
            ) {
                filePath = resolve(
                    configuration.path.context,
                    `.dynamicConfiguration-${String(count)}.json`
                )
                if (!(await isFile(filePath)))
                    break
            }
            await writeFile(filePath, JSON.stringify(dynamicConfiguration))

            const additionalArguments: Array<string> =
                commandLineArguments.splice(3)
            /// region register exit handler to tidy up
            clear = (): void => {
                // NOTE: Close handler have to be synchronous.
                if (isFileSync(filePath))
                    unlinkSync(filePath)
            }
            closeEventHandlers.push(clear)
            /// endregion
            // endregion
            // region handle clear
            /*
                NOTE: Some tasks could depend on previously created artifacts
                packages so a preceding clear should not be performed in that
                cases.
                NOTE: If we have a dependency cycle we need to preserve files
                during pre-install phase.
            */
            if (
                possibleArguments.includes(
                    configuration.givenCommandLineArguments[2]
                ) &&
                (
                    ![
                        'build',
                        'build:types',
                        'check:types',
                        'lint',
                        'preinstall',
                        'test',
                        'test:browser',
                        'test:coverage',
                        'test:coverage:report',
                        'serve',
                        'watch'
                    ].includes(configuration.givenCommandLineArguments[2]) ||
                    /*
                        NOTE: If target artifacts are located next to their
                        source files, we need to clear them first when running
                        dev mode (watching source files and reloading build
                        automatically).
                    */
                    ['serve', 'watch'].includes(
                        configuration.givenCommandLineArguments[2]
                    ) &&
                    configuration.path.source.base ===
                        configuration.path.target.base
                )
            ) {
                if (
                    resolve(configuration.path.target.base) ===
                    resolve(configuration.path.context)
                ) {
                    // Removes all compiled files.
                    await walkDirectoryRecursively(
                        configuration.path.target.base,
                        async (file: File): Promise<false | undefined> => {
                            if (isFilePathInLocation(
                                file.path,
                                configuration.path.ignore
                                    .concat(
                                        configuration.module.directoryNames,
                                        configuration.loader.directoryNames
                                    )
                                    .map((filePath: string): string =>
                                        resolve(
                                            configuration.path.context,
                                            filePath
                                        )
                                    )
                                    .filter((filePath: string): boolean =>
                                        !configuration.path.context.startsWith(
                                            filePath
                                        )
                                    )
                            ))
                                return false

                            for (
                                const type in configuration.buildContext.types
                            )
                                if (new RegExp(
                                    configuration.buildContext.types[
                                        type
                                    ].filePathPattern
                                ).test(file.path)) {
                                    if (file.stats?.isDirectory()) {
                                        await remove(
                                            file.path,
                                            {force: true, recursive: true}
                                        )

                                        return false
                                    }

                                    await unlink(file.path)

                                    break
                                }
                        }
                    )

                    for (
                        const file of (
                            await walkDirectoryRecursively(
                                configuration.path.target.base,
                                () => false,
                                configuration.encoding
                            )
                        )
                    )
                        if (file.name.startsWith('npm-debug'))
                            await unlink(file.path)
                } else
                    await remove(
                        configuration.path.target.base,
                        {force: true, recursive: true}
                    )

                if (await isDirectory(
                    configuration.path.apiDocumentation
                ))
                    await remove(
                        configuration.path.apiDocumentation,
                        {force: true, recursive: true}
                    )

                for (const filePath of configuration.path.tidyUpOnClear)
                    if (filePath)
                        if (isFileSync(filePath))
                            // NOTE: Close handler have to be synchronous.
                            unlinkSync(filePath)
                        else if (isDirectorySync(filePath))
                            removeSync(
                                filePath, {force: true, recursive: true}
                            )

                for (const filePath of globAllSync(
                    configuration.path.tidyUpOnClearGlobs
                ))
                    removeSync(filePath, {force: true, recursive: true})
            }
            // endregion
            // region handle build
            const buildConfigurations: ResolvedBuildConfiguration =
                resolveBuildConfigurationFilePaths(
                    configuration.buildContext.types,
                    configuration.path.source.asset.base,
                    configuration.path.ignore.concat(
                        configuration.module.directoryNames,
                        configuration.loader.directoryNames
                    ).map((filePath: string): string =>
                        resolve(configuration.path.context, filePath)
                    ).filter((filePath: string): boolean =>
                        !configuration.path.context.startsWith(filePath)
                    ),
                    configuration.package.main.fileNames,
                    configuration.module.directoryNames.concat(
                        configuration.loader.directoryNames
                    )
                )

            if ([
                'build',
                'document',
                'test',
                'test:coverage',
                'test:coverage:report'
            ].includes(commandLineArguments[2])) {
                let tidiedUp = false
                /**
                 * Tidies up after the build process (only once). Makes emitted
                 * java script entry files of known build types with a java
                 * script output executable and removes all configured tidy up
                 * paths and globs. Works synchronously since it is used as
                 * close handler.
                 */
                const tidyUp = (): void => {
                    if (tidiedUp)
                        return

                    tidiedUp = true
                    /*
                        Makes all emitted entry chunks of a known build type
                        with a java script output executable.
                    */
                    for (const [chunkName, chunk] of Object.entries(
                        configuration.injection.entry.normalized
                    ))
                        for (const moduleID of chunk) {
                            const filePath: null | string =
                                determineModuleFilePath(
                                    moduleID,
                                    configuration.module.aliases,
                                    configuration.module.replacements
                                        .normal,
                                    {
                                        file: configuration.extensions.file
                                            .internal
                                    },
                                    configuration.path.context,
                                    /*
                                        NOTE: Module ids are already resolved
                                        against the source asset base.
                                    */
                                    '',
                                    configuration.path.ignore,
                                    configuration.module.directoryNames,
                                    configuration.package.main.fileNames,
                                    configuration.package.main
                                        .propertyNames,
                                    configuration.package
                                        .aliasPropertyNames,
                                    configuration.encoding
                                )

                            let type: null | string = null
                            if (filePath)
                                type = determineAssetType(
                                    filePath,
                                    configuration.buildContext.types,
                                    configuration.path
                                )

                            if (
                                typeof type === 'string' &&
                                Object.prototype.hasOwnProperty.call(
                                    configuration.buildContext.types, type
                                )
                            ) {
                                const filePath: string = renderFilePathTemplate(
                                    stripLoader(
                                        configuration.files.compose
                                            .javaScript
                                    ),
                                    {'[name]': chunkName}
                                )
                                /*
                                    NOTE: Close handler have to be
                                    synchronous.
                                */
                                if (
                                    configuration.buildContext.types[
                                        type
                                    ].outputExtension === 'js' &&
                                    isFileSync(filePath)
                                )
                                    chmodSync(filePath, '755')
                            }
                        }

                    for (const filePath of configuration.path.tidyUp)
                        if (filePath)
                            if (isFileSync(filePath))
                                // NOTE: Close handler have to be synchronous.
                                unlinkSync(filePath)
                            else if (isDirectorySync(filePath))
                                removeSync(
                                    filePath, {force: true, recursive: true}
                                )

                    for (const filePath of globAllSync(
                        configuration.path.tidyUpGlobs
                    ))
                        removeSync(filePath, {force: true, recursive: true})
                }

                closeEventHandlers.push(tidyUp)

                /*
                    Triggers complete asset compiling and bundles them into the
                    final productive output.
                */
                processPromises.push(new Promise<ProcessCloseReason>((
                    resolve: ProcessCloseCallback, reject: ProcessErrorCallback
                ): Array<ChildProcess> => {
                    const commandLineArguments: Array<string> = (
                        configuration.commandLine.build.arguments || []
                    ).concat(additionalArguments)

                    void log.info(
                        'Running "' +
                        (
                            `${configuration.commandLine.build.command} ` +
                            commandLineArguments.join(' ')
                        ).trim() +
                        '"'
                    )

                    /*
                        NOTE: Passing arguments separately is deprecated in
                        shell mode since they would only be concatenated.
                    */
                    const childProcess: ChildProcess = spawnChildProcess(
                        [configuration.commandLine.build.command]
                            .concat(commandLineArguments)
                            .join(' '),
                        childProcessOptions
                    )

                    /**
                     * Copies configured additional files and directories from
                     * the source to the target location and tidies up
                     * afterward.
                     */
                    const copyAdditionalFilesAndTidyUp: ProcedureFunction = (
                    ): void => {
                        for (
                            const filePath of
                            configuration.files.additionalPaths
                        ) {
                            const sourcePath: string =
                                join(configuration.path.source.base, filePath)
                            const targetPath: string =
                                join(configuration.path.target.base, filePath)

                            // NOTE: Close handler have to be synchronous.
                            if (isDirectorySync(sourcePath)) {
                                if (isDirectorySync(targetPath))
                                    removeSync(
                                        targetPath,
                                        {force: true, recursive: true}
                                    )

                                copyDirectoryRecursiveSync(
                                    sourcePath, targetPath
                                )
                            } else if (isFileSync(sourcePath))
                                copyFileSync(sourcePath, targetPath)
                        }

                        tidyUp()
                    }

                    const closeHandler: ProcessHandler = getProcessCloseHandler(
                        resolve,
                        reject,
                        null,
                        // NOTE: The given (not the build tool's) command.
                        configuration.givenCommandLineArguments[2] ===
                            'build' ?
                            copyAdditionalFilesAndTidyUp :
                            tidyUp

                    )

                    for (const closeEventName of CLOSE_EVENT_NAMES)
                        childProcess.on(closeEventName, closeHandler)

                    childProcesses.push(childProcess)

                    return childProcesses
                }))
            // endregion
            // region handle pre-install
            } else if (
                configuration.library &&
                configuration.givenCommandLineArguments[2] === 'preinstall'
            ) {
                // Perform all file specific preprocessing stuff.
                let testModuleFilePaths: Array<string> = []
                if (
                    isPlainObject(configuration['test:browser'].injection) &&
                    configuration['test:browser'].injection.entry
                )
                    testModuleFilePaths = determineModuleLocations(
                        configuration['test:browser'].injection.entry as
                            GivenInjection,
                        configuration.module.aliases,
                        configuration.module.replacements.normal,
                        {file: configuration.extensions.file.internal},
                        configuration.path.context,
                        configuration.path.source.asset.base,
                        configuration.path.ignore
                    ).filePaths
                for (const buildConfiguration of buildConfigurations) {
                    const expression: string = (buildConfiguration[
                        configuration.givenCommandLineArguments[2] as keyof
                            ResolvedBuildConfigurationItem
                    ] as string).trim()
                    for (const filePath of buildConfiguration.filePaths)
                        if (!testModuleFilePaths.includes(filePath)) {
                            const evaluated: EvaluationResult = evaluate(
                                `\`${expression}\``,
                                {scope: {
                                    global,
                                    self: configuration,
                                    buildConfiguration,
                                    path,
                                    additionalArguments,
                                    filePath
                                }}
                            )

                            if (evaluated.error)
                                throw new Error(
                                    'Error occurred during processing given ' +
                                    `command: ${evaluated.error}`
                                )

                            void log.info(
                                `Running "${(
                                    evaluated as PositiveEvaluationResult
                                ).result}"`
                            )

                            processPromises.push(
                                new Promise<ProcessCloseReason>((
                                    resolve:
                                        (value: ProcessCloseReason) => void,
                                    reject: (reason: Error) => void
                                ): Array<ChildProcess> => [
                                    handleChildProcess(
                                        execChildProcess(
                                            (
                                                evaluated as
                                                    PositiveEvaluationResult
                                            ).result,
                                            {
                                                encoding:
                                                    configuration.encoding,
                                                ...processOptions
                                            },
                                            (error: Error | null) => {
                                                if (error)
                                                    reject(error)
                                                else
                                                    resolve({
                                                        reason: 'Finished.',
                                                        parameters: []
                                                    })
                                            }
                                        )
                                    )
                                ])
                            )
                        }
                }
            }
            // endregion
            // region handle remaining tasks
            /**
             * Runs all configured tasks of given command line type whose
             * indicator evaluates to a truthy value as child processes and
             * collects their close promises.
             * @param type - Command line task type to handle.
             */
            const handleTask = (type: keyof CommandLineArguments): void => {
                const tasks: Array<Command> =
                    Array.isArray(configuration.commandLine[type]) ?
                        configuration.commandLine[type] :
                        [configuration.commandLine[type]]
                for (const task of tasks) {
                    const evaluated: EvaluationResult = evaluate(
                        (
                            Object.prototype.hasOwnProperty.call(
                                task, 'indicator'
                            ) ? task.indicator as string : 'true'
                        ),
                        {scope: {global, self: configuration, path}}
                    )

                    if (evaluated.error)
                        throw new Error(
                            'Error occurred during processing given task: ' +
                            evaluated.error
                        )

                    if (evaluated.result)
                        processPromises.push(new Promise<ProcessCloseReason>((
                            resolve: ProcessCloseCallback,
                            reject: ProcessErrorCallback
                        ): Array<ChildProcess> => {
                            const commandLineArguments: Array<string> = (
                                task.arguments || []
                            ).concat(additionalArguments)

                            void log.info(
                                'Running "' +
                                (
                                    `${task.command} ` +
                                    commandLineArguments.join(' ')
                                ).trim() +
                                '"'
                            )

                            // NOTE: See notice for build process above.
                            const childProcess: ChildProcess =
                                spawnChildProcess(
                                    [task.command]
                                        .concat(commandLineArguments)
                                        .join(' '),
                                    childProcessOptions
                                )

                            const closeHandler: ProcessHandler =
                                getProcessCloseHandler(resolve, reject)

                            for (const closeEventName of CLOSE_EVENT_NAMES)
                                childProcess.on(closeEventName, closeHandler)
                            childProcesses.push(childProcess)

                            return childProcesses
                        }))
                }
            }
            /// region a-/synchronous
            if ([
                'document',
                'test',
                'test:coverage',
                'test:coverage:report'
            ].includes(
                configuration.givenCommandLineArguments[2]
            )) {
                await Promise.all(processPromises)

                handleTask(
                    configuration.givenCommandLineArguments[2] as keyof
                        CommandLineArguments
                )
            } else if ([
                'build:types',
                'check:types',
                'lint',
                'serve',
                'test:browser'
            ].includes(configuration.givenCommandLineArguments[2]))
                handleTask(
                    configuration.givenCommandLineArguments[2] as
                        keyof CommandLineArguments
                )
            /// endregion
            // endregion
        }
        let finished = false
        /**
         * Triggers all registered close event handlers once when the process
         * closes.
         * @param parameters - Close event arguments to forward.
         */
        const closeHandler: ProcessHandler = (
            ...parameters: Array<unknown>
        ): void => {
            if (finished)
                return

            finished = true

            /*
                NOTE: Close events provide an exit code, a signal name or an
                uncaught error. Each handler has to run (to tidy up) and must
                not throw: Throwing within an exit handler makes node exit
                with code 7 instead of the original one.
            */
            for (const closeEventHandler of closeEventHandlers)
                try {
                    closeEventHandler(...parameters)
                } catch (error) {
                    console.error(error)
                }

            /*
                NOTE: Listening to uncaught exceptions prevents node from
                exiting, so exit after tidying up.
            */
            if (parameters[0] instanceof Error) {
                console.error(parameters[0])

                process.exit(1)
            }
        }
        for (const closeEventName of CLOSE_EVENT_NAMES)
            process.on(closeEventName, closeHandler)
        if (
            import.meta.main &&
            (
                configuration.givenCommandLineArguments.length < 3 ||
                !possibleArguments.includes(
                    configuration.givenCommandLineArguments[2]
                )
            )
        )
            void log.info(
                `Give one of "${possibleArguments.join('", "')}" as command`,
                'line argument. You can provide a json string as second',
                'parameter to dynamically overwrite some configurations.\n'
            )
        // endregion
        // region forward nested return codes
        try {
            await Promise.all(processPromises)
        } catch (error) {
            void log.error(error)

            process.exit((error as ProcessError).returnCode)
        }
        // endregion
    } catch (error) {
        if (configuration.debug)
            throw error
        else {
            void log.error(error)

            // NOTE: Forward nested return codes.
            process.exitCode = (error as {returnCode?: number}).returnCode ?? 1
        }
    }

    return clear
}

if (import.meta.main)
    void main()

export default main
