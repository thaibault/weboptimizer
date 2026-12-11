// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module ejsLoader */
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
// region
import type {
    EvaluationResult, Encoding, Mapping, RecursivePartial
} from 'clientnode'
import type {
    Options, AsyncTemplateFunction as EJSAsyncTemplateFunction
} from 'ejs'
import type {LoaderContext} from 'webpack'

import type {FileResult} from '@babel/core'

import type {Extensions, Replacements, ResolvedConfiguration} from './type'

import {transform as babelTransform} from '@babel/core'
import {
    convertSubstringInPlainObject,
    copy,
    evaluate,
    extend,
    Logger,
    UTILITY_SCOPE
} from 'clientnode'
import ejs from 'ejs'
import {readFile} from 'fs/promises'
import {minify as minifyHTML} from 'html-minifier'
import {extname} from 'path'

import getConfiguration from './configurator'
import {determineModuleFilePath} from './helper'
// endregion
// region types
export type TemplateFunction = EJSAsyncTemplateFunction
export type CompilerOptions =
    Options &
    {
        encoding: Encoding
        isString?: boolean
    }
export type CompileFunction =
    (
        template: string,
        options?: Partial<CompilerOptions>,
        compileSteps?: number
    ) => TemplateFunction
export type LoaderConfiguration =
    Mapping<unknown> &
    {
        compiler: Partial<CompilerOptions>
        compileSteps: number
        compress: {
            html: Mapping<unknown>
            javaScript: boolean
        }
        context: string
        debug: boolean
        extensions: Extensions
        locals?: Mapping<unknown>
        module: {
            aliases: Mapping
            replacements: Replacements
        }
        pathsToIgnore: Array<string>
    }
// endregion
export const log = new Logger({name: 'weboptimizer.ejs-loader'})
/**
 * Main transformation function.
 * @param source - Input string to transform.
 * @returns Transformed string.
 */
export const loader = async function(
    this: (
        Partial<LoaderContext<LoaderConfiguration>> &
        {async: (result: unknown) => void}
    ),
    source: string
): Promise<void> {
    const callback = this.async()

    const configuration: ResolvedConfiguration = await getConfiguration()

    const givenOptions: RecursivePartial<LoaderConfiguration> =
        convertSubstringInPlainObject(
            extend<LoaderConfiguration>(
                true,
                {
                    compiler: {
                        async: true,
                        localsName: '_'
                    },
                    compileSteps: 2,
                    compress: {
                        html: {},
                        javaScript: true
                    },
                    context: './',
                    debug: false,
                    extensions: {
                        file: {
                            alias: {'.js': ['.js', '.ts', '.tsx', '.jsx']},
                            external: [],
                            internal: [
                                '.js', '.json',
                                '.css',
                                '.svg', '.png', '.jpg', '.gif', '.ico',
                                '.html',
                                '.eot', '.ttf', '.woff', '.woff2'
                            ]
                        }
                    },
                    module: {
                        aliases: {},
                        replacements: {}
                    },
                    pathsToIgnore: []
                },
                this.getOptions ?
                    this.getOptions() :
                    (
                        this.query as
                            RecursivePartial<LoaderConfiguration> | null
                    ) ?? {}
            ),
            /#%%%#/g,
            '!'
        )

    /**
     * Creates a template function for given template file path (or template
     * content if the "isString" option is set) which renders it with given
     * locals through the given number of compile steps.
     * @param template - Template file path or content.
     * @param nestedGivenOptions - Compiler options to use.
     * @param compileSteps - Number of alternating compile and evaluation steps
     * to perform.
     * @returns Template function resolving to the rendered result.
     */
    const compile: CompileFunction = (
        template: string,
        nestedGivenOptions = givenOptions.compiler,
        compileSteps = 2
    ): TemplateFunction => async (
        locals: (
            Array<Array<string>> | Array<Mapping<unknown>> | Mapping<unknown>
        ) = {}
    ): Promise<string> => {
        const options = {filename: template, ...nestedGivenOptions || {}}
        const givenLocals: Array<unknown> =
            ([] as Array<unknown>).concat(locals)

        /**
         * Resolves and renders given template request (as used by "include"
         * within templates). Additional locals can be provided via an
         * evaluated query string. Resolved files without query which are no
         * ejs templates are included as they are.
         * @param request - Template request with an optional query.
         * @param nestedLocals - Locals to render the included template with.
         * @returns A promise resolving to the rendered (or plain) file
         * content.
         */
        const importFile = async (
            request: string, nestedLocals: Mapping<unknown> = {}
        ): Promise<string> => {
            const template: string = request.replace(/^(.+)\?[^?]+$/, '$1')
            const queryMatch: Array<string> | null =
                /^[^?]+\?(.+)$/.exec(request)

            if (queryMatch) {
                const evaluated: EvaluationResult<Mapping<unknown>> =
                    evaluate<Mapping<unknown>>(
                        queryMatch[1],
                        {scope: {compile, locals, request, source, template}}
                    )
                if (evaluated.error)
                    void log.warn(
                        'Error occurred during processing given query:',
                        evaluated.error
                    )
                else if (evaluated.result)
                    extend(true, nestedLocals, evaluated.result)
            }

            let nestedOptions = copy(options) as CompilerOptions

            delete nestedOptions.client

            nestedOptions = extend(
                true,
                {encoding: configuration.encoding},
                nestedOptions,
                nestedLocals.options as Partial<CompilerOptions> | undefined ||
                {},
                options
            )

            if (nestedOptions.isString)
                return await compile(template, nestedOptions)(nestedLocals)

            const templateFilePath: null | string = determineModuleFilePath(
                template,
                givenOptions.module?.aliases,
                givenOptions.module?.replacements,
                {file: givenOptions.extensions?.file.internal || []},
                givenOptions.context,
                configuration.path.source.asset.base,
                configuration.path.ignore.concat(
                    givenOptions.pathsToIgnore ?? []
                ),
                configuration.module.directoryNames,
                configuration.package.main.fileNames,
                configuration.package.main.propertyNames,
                configuration.package.aliasPropertyNames,
                configuration.encoding
            )

            if (templateFilePath) {
                if (this.addDependency)
                    this.addDependency(templateFilePath)
                /*
                    NOTE: If there aren't any locals options or variables and
                    file doesn't seem to be an ejs template we simply load
                    included file content.
                */
                if (queryMatch || templateFilePath.endsWith('.ejs'))
                    return await compile(templateFilePath, nestedOptions)(
                        nestedLocals
                    )

                return await readFile(
                    templateFilePath, {encoding: nestedOptions.encoding}
                )
            }

            throw new Error(
                `Given template file "${template}" couldn't be resolved.`
            )
        }

        /**
         * Minifies given html content. Legacy "html-minifier-terser" option
         * names are mapped to their "html-minifier" counterparts and
         * unsupported ones are removed.
         * @param content - Html content to minify.
         * @returns A promise resolving to the minified html.
         */
        const compressHTML = (content: string): Promise<string> => {
            const minifierOptions: Mapping<unknown> = extend(
                true,
                {
                    caseSensitive: true,
                    collapseInlineTagWhitespace: true,
                    collapseWhitespace: true,
                    conservativeCollapse: true,
                    minifyCSS: true,
                    minifyJS: true,
                    processScripts: [
                        'text/ng-template', 'text/x-handlebars-template'
                    ],
                    removeAttributeQuotes: true,
                    removeComments: true,
                    removeDefaultTypeAttributes: true,
                    removeRedundantAttributes: true,
                    sortAttributes: true,
                    sortClassNames: true,
                    // NOTE: Avoids whitespace around placeholder in tags.
                    trimCustomFragments: true,
                    useShortDoctype: true
                },
                givenOptions.compress?.html || {}
            )
            /*
                NOTE: Given options are shared with "html-webpack-plugin" and
                "html-loader" which are based on "html-minifier-terser" so we
                have to map its option names to "html-minifier".
            */
            const renamedOptions: Mapping<boolean | undefined> = {}
            for (const [oldName, newName] of [
                ['removeScriptTypeAttributes', 'removeDefaultTypeAttributes'],
                [
                    'removeStyleLinkTypeAttributes',
                    'removeDefaultTypeAttributes'
                ],
                ['sortClassName', 'sortClassNames']
            ])
                if (Object.prototype.hasOwnProperty.call(
                    minifierOptions, oldName
                )) {
                    renamedOptions[newName] =
                        Boolean(renamedOptions[newName]) ||
                        Boolean(minifierOptions[oldName])
                    delete minifierOptions[oldName]
                }
            Object.assign(minifierOptions, renamedOptions)
            for (const name of [
                'html5',
                'processConditionalComments',
                'removeCDATASectionsFromCDATA',
                'removeCommentsFromCDATA'
            ])
                delete minifierOptions[name]

            return minifyHTML(content, minifierOptions)
        }

        let result: string | TemplateFunction = template
        const isString = Boolean(options.isString)
        delete options.isString

        // NOTE: Needed to have standalone usable code afterward.
        if (compileSteps % 2)
            options.client = true

        let stepLocals: Array<string> | Mapping<unknown>
        let scope: Mapping<unknown> = {}

        for (let step = 1; step <= compileSteps; step += 1) {
            // On every odd compile step we have to determine the environment.
            if (step % 2) {
                // region determine scope
                const localsIndex: number = Math.round(step / 2) - 1
                stepLocals = (localsIndex < givenLocals.length) ?
                    givenLocals[localsIndex] as
                        Array<string> | Mapping<unknown> :
                    {}
                scope = {}
                if (step < 3 && 1 < compileSteps)
                    scope = {
                        ...UTILITY_SCOPE,
                        configuration,
                        include: importFile,
                        ...(Array.isArray(stepLocals) ? {} : stepLocals)
                    }
                else if (!Array.isArray(stepLocals))
                    scope = stepLocals
                // endregion
            }

            if (typeof result === 'string') {
                const filePath: string | undefined =
                    isString ? options.filename : result
                if (filePath && extname(filePath) === '.js')
                    result = await import(filePath) as TemplateFunction
                else {
                    if (!isString) {
                        let encoding: Encoding = configuration.encoding
                        if (typeof options.encoding === 'string')
                            encoding = options.encoding
                        result = await readFile(result, {encoding})
                    }
                    if (step === compileSteps && givenOptions.compress?.html)
                        result = await compressHTML(result)

                    if (step === compileSteps && compileSteps % 2) {
                        /*
                            We have to use the templace class directly to get
                            the generated source code.
                         */
                        // NOTE: Compile the result of previous steps.
                        const templateInstance: ejs.Template =
                            new ejs.Template(result, options)

                        templateInstance.compile()
                        const compiledSourceCode =
                            templateInstance.source

                        result = `export default ${
                            options.async ? 'async ' : ''
                        }function(${options.localsName as string}) {
                            var escapeFn = function(value) {
                                return String(value)
                                    .replace(
                                        /[&<>"']/g,
                                        function(char) {
                                            return {
                                                '&': '&amp;',
                                                '<': '&lt;',
                                                '>': '&gt;',
                                                '"': '&quot;',
                                                "'": "&#39;"
                                            }[char]
                                        }
                                    )
                            };
                            var include = function() {
                                throw new Error('Include not implemented.')
                            };
                            var rethrow = function rethrow(
                                err, str, flnm, lineno, esc
                            ) {
                                var lines = str.split('\\n');
                                var start = Math.max(lineno - 3, 0);
                                var end = Math.min(
                                    lines.length, lineno + 3
                                );
                                var filename = esc(flnm);
                                // Error context
                                var context = lines
                                    .slice(start, end)
                                    .map(function (line, i) {
                                        var curr = i + start + 1;
                                        return (
                                            curr == lineno ?
                                                ' >> ' :
                                                '    '
                                            ) +
                                            curr +
                                            '| ' +
                                            line;
                                    })
                                    .join('\\n');
                                // Alter exception message
                                err.path = filename;
                                err.message =
                                    (filename || 'ejs') +
                                    ':' +
                                    lineno +
                                    '\\n' +
                                    context +
                                    '\\n\\n' +
                                    err.message;
                                throw err;
                            };
                            ${compiledSourceCode}
                        };`.trim()
                    } else
                        result = ejs.compile(result, options) as
                            EJSAsyncTemplateFunction
                }
            } else {
                result = await result(scope)

                if (givenOptions.compress?.html)
                    result = await compressHTML(result)
            }
        }

        if (compileSteps % 2) {
            const processed: FileResult | null = await new Promise(
                (resolve, reject) => {
                    babelTransform(
                        result as string,
                        {
                            ast: false,
                            babelrc: false,
                            comments: !givenOptions.compress?.javaScript,
                            filename: options.filename || 'unknown',
                            minified: givenOptions.compress?.javaScript,
                            presets: [],
                            sourceMaps: false,
                            sourceType: 'module'
                        },
                        (error: Error | null, file: FileResult | null) => {
                            if (error)
                                reject(error)
                            else
                                resolve(file)
                        }
                    )
                })

            if (typeof processed?.code === 'string')
                result = processed.code

            return (
                `${options.strict ? `'use strict';\n` : ''}${result as string}`
            )
        }

        if (typeof result === 'string') {
            result = result
                .replace(
                    new RegExp(
                        `<script +processing-workaround *` +
                        `(?:= *(?:" *"|' *') *)?>([\\s\\S]*?)</ *script *>`,
                        'ig'
                    ),
                    '$1'
                )
                .replace(
                    new RegExp(
                        `<script +processing(-+)-workaround *` +
                        `(?:= *(?:" *"|' *') *)?>([\\s\\S]*?)</ *script *>`,
                        'ig'
                    ),
                    '<script processing$1workaround>$2</script>'
                )

            return result
        }

        return ''
    }

    try {
        callback(
            null,
            await compile(
                source,
                {
                    ...givenOptions.compiler,
                    client: Boolean((givenOptions.compileSteps ?? 2) % 2),
                    compileDebug: givenOptions.debug,
                    debug: givenOptions.debug,
                    filename: this.resourcePath || 'unknown',
                    isString: true
                },
                givenOptions.compileSteps
            )(givenOptions.locals || {})
        )
    } catch (error) {
        callback(error as Error)
    }
}

export default loader
