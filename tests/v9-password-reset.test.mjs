import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const session=await readFile(new URL("../src/standalone/session.js",import.meta.url),"utf8");
const app=await readFile(new URL("../src/modules/auth/Login.jsx",import.meta.url),"utf8");

assert.match(session,/auth\/v1\/recover/);
assert.match(session,/options:\{redirectTo\}/);
assert.match(session,/auth\/v1\/user/);
assert.match(session,/takeRecoverySession/);
assert.match(app,/Olvidé mi contraseña/);
assert.match(app,/requestPasswordReset\(mail,new URL\("\/v9\.html",window\.location\.origin\)\.toString\(\)\)/);
assert.match(app,/GUARDAR NUEVA CONTRASEÑA/);
assert.match(app,/V9_INVALID_CREDENTIALS/);
assert.match(app,/V9_ROLE_NOT_ALLOWED/);
assert.match(app,/Si el correo está registrado/);
console.log("V9 password-reset flow source checks passed");
