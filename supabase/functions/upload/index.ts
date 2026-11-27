// Starts the upload function on the hosted service. The work is in handler.js.
import {createHandler} from './handler.js';
import {serviceAddress, secretKey} from '../_shared/service.ts';

Deno.serve(createHandler({url: serviceAddress(), secretKey: secretKey()}));
