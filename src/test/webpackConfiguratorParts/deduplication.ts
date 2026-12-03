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
import type {Compiler} from 'webpack'

import type {WebpackExtendedResolveData} from '../../type'

import {
    afterEach, beforeEach, describe, expect, jest, test
} from '@jest/globals'
import {mkdir, mkdtemp, rm, writeFile} from 'fs/promises'
import {tmpdir} from 'os'
import {join} from 'path'

import {
    createModuleConsolidationPlugin, createModuleConsolidator
} from '../../webpackConfiguratorParts/deduplication'
import {log} from '../../webpackConfiguratorParts/log'
// endregion
/**
 * Creates a package with an index file in given location.
 * @param location - Package directory.
 * @param name - Package name.
 * @param version - Package version.
 * @returns A promise resolving to the index file path.
 */
const createPackage = async (
    location: string, name: string, version: string
): Promise<string> => {
    await mkdir(location, {recursive: true})
    await writeFile(
        join(location, 'package.json'), JSON.stringify({name, version})
    )

    const filePath = join(location, 'index.js')
    await writeFile(filePath, '')

    return filePath
}
/**
 * Creates resolve data for given resource.
 * @param resource - Resolved resource path.
 * @returns Created resolve data.
 */
const createResolveData = (resource: string): WebpackExtendedResolveData => ({
    createData: {
        rawRequest: resource,
        request: resource,
        resource,
        userRequest: resource
    },
    request: resource
} as WebpackExtendedResolveData)

describe('webpackConfiguratorParts/deduplication', (): void => {
    let root = ''
    let context = ''
    beforeEach(async (): Promise<void> => {
        root = await mkdtemp(join(tmpdir(), 'weboptimizer-deduplication-'))
        context = join(root, 'project')
        await mkdir(context)
    })
    afterEach(async (): Promise<void> => {
        await rm(root, {force: true, recursive: true})
    })

    test('consolidates nested package copies', async (): Promise<void> => {
        const target = await createPackage(
            join(context, 'node_modules/a'), 'a', '1.0.0'
        )
        const nested = await createPackage(
            join(context, 'node_modules/b/node_modules/a'), 'a', '1.0.0'
        )
        const result = createResolveData(nested)

        await createModuleConsolidator(context)(result)

        expect(result.request).toBe(target)
        expect(result.createData).toStrictEqual({
            rawRequest: target,
            request: target,
            resource: target,
            userRequest: target
        })
    })
    test('consolidates packages outside context', async (): Promise<void> => {
        const target = await createPackage(
            join(context, 'node_modules/a'), 'a', '1.0.0'
        )
        const linked = await createPackage(
            join(root, 'linked/node_modules/a'), 'a', '1.0.0'
        )
        const result = createResolveData(linked)

        await createModuleConsolidator(context)(result)

        expect(result.createData.resource).toBe(target)
    })
    test('warns about different versions', async (): Promise<void> => {
        await createPackage(join(context, 'node_modules/a'), 'a', '1.0.0')
        const nested = await createPackage(
            join(context, 'node_modules/b/node_modules/a'), 'a', '2.0.0'
        )
        const result = createResolveData(nested)
        const warn = jest.spyOn(log, 'warn').mockImplementation(
            (): Promise<void> => Promise.resolve()
        )

        try {
            await createModuleConsolidator(context)(result)

            expect(result.createData.resource).toBe(nested)
            expect(warn).toHaveBeenCalledTimes(1)
            const alternative = join(context, 'node_modules/a/index.js')
            expect(warn.mock.calls[0].join(' '))
                .toContain(`redundancies with "${alternative}"`)
        } finally {
            warn.mockRestore()
        }
    })
    test('keeps other requests', async (): Promise<void> => {
        const consolidator = createModuleConsolidator(context)
        const local = join(context, 'index.js')
        await writeFile(local, '')
        const single = await createPackage(
            join(context, 'node_modules/a'), 'a', '1.0.0'
        )
        const unique = await createPackage(
            join(context, 'node_modules/b/node_modules/c'), 'c', '1.0.0'
        )

        for (const resource of [
            '',
            local,
            single,
            unique,
            join(context, 'node_modules/b/node_modules/missing/index.js')
        ]) {
            const result = createResolveData(resource)

            await consolidator(result)

            expect(result.createData.resource).toBe(resource)
        }
    })
    test('createModuleConsolidationPlugin', (): void => {
        const taps: Array<[string, unknown]> = []
        createModuleConsolidationPlugin(context).apply({hooks: {
            normalModuleFactory: {tap: (
                name: string,
                callback: (normalModuleFactory: unknown) => void
            ): void => {
                taps.push([name, callback])
                callback({hooks: {afterResolve: {tapPromise: (
                    name: string, consolidator: unknown
                ): void => {
                    taps.push([name, consolidator])
                }}}})
            }}
        }} as unknown as Compiler)

        expect(taps).toHaveLength(2)
        expect(taps.map(([name]): string => name)).toStrictEqual([
            'WebOptimizerModuleConsolidation',
            'WebOptimizerModuleConsolidation'
        ])
        expect(typeof taps[1][1]).toBe('function')
    })
})
