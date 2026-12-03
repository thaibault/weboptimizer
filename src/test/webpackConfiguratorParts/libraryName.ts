// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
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
    LibraryNameConfiguration
} from '../../webpackConfiguratorParts/libraryName'

import {describe} from '@jest/globals'
import {testEach} from 'clientnode/test-helper'

import {determineLibraryName} from '../../webpackConfiguratorParts/libraryName'
// endregion
/**
 * Creates a minimal configuration to determine a library name from.
 * @param exportFormat - Export format of the bundle itself.
 * @param name - Application name.
 * @param libraryName - Explicitly configured library name.
 * @param entryNames - Names of all normalized entries.
 * @returns Created configuration.
 */
const createConfiguration = (
    exportFormat: string,
    name = 'my-library',
    libraryName = '',
    entryNames: Array<string> = ['index']
): LibraryNameConfiguration => ({
    exportFormat: {
        external: exportFormat, self: exportFormat
    } as LibraryNameConfiguration['exportFormat'],
    injection: {
        entry: {
            normalized: Object.fromEntries(
                entryNames.map((name: string): [string, Array<string>] =>
                    [name, [`./${name}`]]
                )
            )
        }
    },
    libraryName,
    name
})

describe('webpackConfiguratorParts/libraryName', (): void => {
    testEach<typeof determineLibraryName>(
        'determineLibraryName',
        determineLibraryName,

        [undefined, createConfiguration('modern-module')],
        [undefined, createConfiguration('modern-module', 'a', 'lib')],
        ['lib', createConfiguration('module', 'a', 'lib')],
        ['lib', createConfiguration('var', 'a', 'lib', ['a', 'b'])],
        ['[name]', createConfiguration('module', 'a', '', ['a', 'b'])],
        ['my-library', createConfiguration('module')],
        ['my-library', createConfiguration('umd')],
        ['myLibrary', createConfiguration('var')],
        ['myLibrary', createConfiguration('window')],
        [
            ['myA', 'b'],
            createConfiguration('assign', 'a', '*', ['my-a', 'b'])
        ],
        [undefined, createConfiguration('umd', 'a', '*', ['my-a', 'b'])],
        [undefined, createConfiguration('module', '*')]
    )
})
