// #!/usr/bin/env babel-node
// -*- coding: utf-8 -*-
/** @module webpackConfiguratorParts/log */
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
import {Logger} from 'clientnode'
// endregion
export const log = new Logger({name: 'weboptimizer.webpack-configurator'})
