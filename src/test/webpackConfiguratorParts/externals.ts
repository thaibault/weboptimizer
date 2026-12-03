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
import type {ResolvedConfiguration} from '../../type'
import type {
    ImplicitExternalsCallback
} from '../../webpackConfiguratorParts/externals'

import {afterAll, beforeAll, describe, expect, test} from '@jest/globals'
import {resolve} from 'path'

import {load} from '../../configurator'
import {
    createImplicitExternalsHandler
} from '../../webpackConfiguratorParts/externals'
// endregion
/*
    NOTE: Compiled tests are running from "dist/test" but expect the sources
    to be located in the current working directory.
*/
const PREVIOUS_WORKING_DIRECTORY = process.cwd()
let configuration: ResolvedConfiguration
beforeAll(async (): Promise<void> => {
    process.chdir(resolve(import.meta.dirname, '../../../src'))
    configuration = await load()
})
afterAll((): void => {
    process.chdir(PREVIOUS_WORKING_DIRECTORY)
})
/**
 * Determines the arguments the externals handler reports for given request.
 * @param request - Request to determine.
 * @param givenConfiguration - Configuration to create the handler with.
 * @returns Reported callback arguments.
 */
const determine = (
    request: string | undefined,
    givenConfiguration: ResolvedConfiguration = configuration
): Parameters<ImplicitExternalsCallback> => {
    const results: Array<Parameters<ImplicitExternalsCallback>> = []
    createImplicitExternalsHandler(givenConfiguration)(
        {context: givenConfiguration.path.context, request} as
            Parameters<ReturnType<typeof createImplicitExternalsHandler>>[0],
        (...parameters: Parameters<ImplicitExternalsCallback>): void => {
            results.push(parameters)
        }
    )

    // NOTE: The callback has to be called exactly once synchronously.
    expect(results).toHaveLength(1)

    return results[0]
}
/**
 * Creates a configuration copy with given external aliases and export format.
 * @param aliases - External aliases to set.
 * @param exportFormat - External export format to set.
 * @returns Created configuration.
 */
const createConfiguration = (
    aliases: ResolvedConfiguration['injection']['external']['aliases'],
    exportFormat = 'umd'
): ResolvedConfiguration => ({
    ...configuration,
    exportFormat: {
        ...configuration.exportFormat, external: exportFormat
    } as ResolvedConfiguration['exportFormat'],
    injection: {
        ...configuration.injection,
        external: {...configuration.injection.external, aliases}
    }
})

describe('webpackConfiguratorParts/externals', (): void => {
    test('createImplicitExternalsHandler bundles local modules', (): void => {
        expect(determine(undefined)).toStrictEqual([])
        expect(determine('./helper')).toStrictEqual([])
    })
    test('createImplicitExternalsHandler marks dependencies', (): void => {
        const {external: exportFormat} = configuration.exportFormat

        expect(determine('clientnode'))
            .toStrictEqual([undefined, 'clientnode', exportFormat])
        expect(determine('!!clientnode'))
            .toStrictEqual([undefined, 'clientnode', exportFormat])
        expect(determine('node_modules/clientnode'))
            .toStrictEqual([undefined, 'clientnode', exportFormat])
        expect(determine('path'))
            .toStrictEqual([undefined, 'path', exportFormat])
    })
    test('createImplicitExternalsHandler applies aliases', (): void => {
        expect(determine('clientnode', createConfiguration({
            clientnode: 'Client'
        }))).toStrictEqual([
            undefined,
            {
                amd: 'Client',
                commonjs: 'Client',
                commonjs2: 'Client',
                default: 'clientnode',
                root: 'Client'
            },
            'umd'
        ])
        expect(determine('clientnode', createConfiguration({
            clientnode: (request: string, key: string): string =>
                `${request}-${key}`
        }))).toStrictEqual([
            undefined,
            {
                amd: 'clientnode-amd',
                commonjs: 'clientnode-commonjs',
                commonjs2: 'clientnode-commonjs2',
                default: 'clientnode',
                root: 'clientnode-root'
            },
            'umd'
        ])
        expect(determine('clientnode', createConfiguration({
            clientnode: {commonjs: 'client-node', default: 'client'}
        }))).toStrictEqual([
            undefined,
            {
                amd: 'client',
                commonjs: 'client-node',
                commonjs2: 'client',
                default: 'client',
                root: 'client'
            },
            'umd'
        ])
    })
    test('createImplicitExternalsHandler selects export format', (
    ): void => {
        const aliases = {clientnode: {default: 'client-node', var: 'a-b'}}

        expect(determine('clientnode', createConfiguration(aliases, 'var')))
            .toStrictEqual([undefined, 'aB', 'var'])
        expect(determine(
            'clientnode', createConfiguration(aliases, 'commonjs')
        )).toStrictEqual([undefined, 'client-node', 'commonjs'])
        expect(determine('path', createConfiguration({}, 'window')))
            .toStrictEqual([undefined, 'path', 'window'])
        expect(determine('clientnode', createConfiguration({
            clientnode: {
                default: 'client', root: ['a-b', 'c'] as unknown as string
            }
        }))).toStrictEqual([
            undefined,
            {
                amd: 'client',
                commonjs: 'client',
                commonjs2: 'client',
                default: 'client',
                root: ['aB', 'c']
            },
            'umd'
        ])
    })
})
