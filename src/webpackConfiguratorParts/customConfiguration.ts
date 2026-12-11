// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/customConfiguration */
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
import type {PlainObject} from 'clientnode'

import {isPlainObject, optionalImport} from 'clientnode'
import {stat} from 'fs/promises'
import {extname, resolve} from 'path'
import {pathToFileURL} from 'url'

import {log} from './log'
// endregion
/**
 * Loads an optional webpack configuration file of the project (like
 * "webpack.json" or "webpack.config.js").
 * @param context - Project directory to resolve given path against.
 * @param path - Path to the configuration file (relative to given context).
 * @returns Promise resolving to the loaded configuration or "null" if not
 * available.
 */
export const loadCustomConfiguration = async (
    context: string, path: null | string | undefined
): Promise<null | PlainObject> => {
    if (!path)
        return null

    /*
        NOTE: Configured paths are relative to the project (and not to this
        module).
    */
    const filePath: string = resolve(context, path)
    let isFile = false
    try {
        isFile = (await stat(filePath)).isFile()
    } catch {
        // NOTE: Not existing files are reported below.
    }
    if (!isFile) {
        void log.debug(`Optional configuration file "${filePath}" not found.`)

        return null
    }

    const module: null | PlainObject = await optionalImport<PlainObject>(
        pathToFileURL(filePath).href,
        // NOTE: Json modules can only be imported with given type.
        extname(filePath) === '.json' ? {with: {type: 'json'}} : {}
    )
    let result: unknown =
        module && 'default' in module ? module.default : module
    /*
        NOTE: Transpiled modules (e.g. "exports.default") may be wrapped
        twice.
    */
    if (
        isPlainObject(result) &&
        'default' in result &&
        Object.keys(result).every((key: string): boolean =>
            ['__esModule', 'default'].includes(key)
        )
    )
        result = result.default
    if (isPlainObject(result))
        return result

    void log.warn(`Failed to load configuration file "${filePath}".`)

    return null
}
