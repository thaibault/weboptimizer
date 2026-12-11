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
import {afterAll, beforeAll, expect, test} from '@jest/globals'
import {mkdtemp, rm, writeFile} from 'fs/promises'
import {tmpdir} from 'os'
import {join} from 'path'

import {
    loadCustomConfiguration
} from '../../webpackConfiguratorParts/customConfiguration'
// endregion
let context = ''
beforeAll(async (): Promise<void> => {
    context = await mkdtemp(join(tmpdir(), 'weboptimizer-configuration-'))

    await writeFile(
        join(context, 'webpack.json'),
        JSON.stringify({output: {publicPath: '/json/'}})
    )
    await writeFile(
        join(context, 'webpack.config.js'),
        'export default {output: {publicPath: "/javaScript/"}}\n'
    )
})
afterAll(async (): Promise<void> => {
    await rm(context, {force: true, recursive: true})
})

test('loadCustomConfiguration', async (): Promise<void> => {
    // NOTE: Paths are resolved against the given context.
    expect(await loadCustomConfiguration(context, './webpack.json'))
        .toStrictEqual({output: {publicPath: '/json/'}})
    expect(await loadCustomConfiguration(context, './webpack.config.js'))
        .toStrictEqual({output: {publicPath: '/javaScript/'}})

    expect(await loadCustomConfiguration(context, './not-existing.json'))
        .toStrictEqual(null)
    expect(await loadCustomConfiguration(context, '')).toStrictEqual(null)
    expect(await loadCustomConfiguration(context, null)).toStrictEqual(null)
})
