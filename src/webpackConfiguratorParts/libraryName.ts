// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/libraryName */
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
import type {ResolvedConfiguration} from '../type'

import {convertToValidVariableName} from 'clientnode'
// endregion
export const EXPORT_FORMATS_NEEDING_A_VALID_VARIABLE_NAME =
    ['assign', 'global', 'this', 'var', 'window']
export const EXPORT_FORMATS_NEEDING_UNSET_LIBRARY_NAME = ['modern-module']
/**
 * Configuration properties needed to determine the library name.
 */
export type LibraryNameConfiguration = Pick<
    ResolvedConfiguration, 'exportFormat' | 'libraryName' | 'name'
> & {
    injection: {
        entry: Pick<ResolvedConfiguration['injection']['entry'], 'normalized'>
    }
}
/**
 * Determines the library name to export the bundle with. Export formats
 * assigning to a variable need a valid variable name, while formats like
 * "modern-module" need no library name at all.
 * @param configuration - Configuration to derive the library name from.
 * @returns Determined library name (one per entry if "*" was given) or
 * "undefined" if no name should be set.
 */
export const determineLibraryName = (
    configuration: LibraryNameConfiguration
): Array<string> | string | undefined => {
    if (EXPORT_FORMATS_NEEDING_UNSET_LIBRARY_NAME.includes(
        configuration.exportFormat.self
    ))
        return undefined

    let libraryName: Array<string> | string | undefined
    if (configuration.libraryName)
        libraryName = configuration.libraryName
    else if (Object.keys(configuration.injection.entry.normalized).length > 1)
        libraryName = '[name]'
    else {
        libraryName = configuration.name
        if (EXPORT_FORMATS_NEEDING_A_VALID_VARIABLE_NAME.includes(
            configuration.exportFormat.self
        ))
            libraryName = convertToValidVariableName(libraryName)
    }

    if (libraryName === '*')
        libraryName = EXPORT_FORMATS_NEEDING_A_VALID_VARIABLE_NAME.includes(
            configuration.exportFormat.self
        ) ?
            Object.keys(
                configuration.injection.entry.normalized
            ).map((name: string): string => convertToValidVariableName(name)) :
            undefined

    return libraryName
}
