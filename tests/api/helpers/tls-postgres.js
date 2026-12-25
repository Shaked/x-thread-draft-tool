// A Postgres server over real TLS on 127.0.0.1, for tests/api/database-tls.test.js. TLS and the wire protocol are real, and PGlite
// answers the SQL. It asks for the password in clear text, so a test can prove that an app that refuses the certificate never sent it.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import tls from 'node:tls'

const SSL_REQUEST = 80877103
const AUTH_CLEARTEXT = Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 3])
const AUTH_OK_AND_READY = Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49])

/** A self-signed certificate for one host name, made for this run: no private key is kept in the repository. */
export function makeCertificate(dir, host) {
  const [certFile, keyFile] = [join(dir, `${host}.crt`), join(dir, `${host}.key`)]
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', `/CN=${host}`,
    '-addext', `subjectAltName=DNS:${host}`, '-keyout', keyFile, '-out', certFile
  ], { stdio: 'pipe' })
  return { certFile, cert: readFileSync(certFile), key: readFileSync(keyFile) }
}

/** Serves one TLS connection: password first, then every message goes to PGlite in order. */
function serve(socket, pg, seen) {
  let buffer = Buffer.alloc(0)
  let started = false
  let work = Promise.resolve()
  socket.on('error', () => {})
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      // The first message has no type byte.
      const head = started ? 1 : 0
      if (buffer.length < head + 4) return
      const size = head + buffer.readUInt32BE(head)
      if (buffer.length < size) return
      const message = buffer.subarray(0, size)
      buffer = buffer.subarray(size)
      const type = started ? String.fromCharCode(message[0]) : 'startup'
      if (type === 'startup') {
        started = true
        socket.write(AUTH_CLEARTEXT)
      } else if (type === 'p') {
        seen.passwords.push(message.toString('utf8', 5, size - 1))
        socket.write(AUTH_OK_AND_READY)
      } else if (type === 'X') {
        socket.end()
      } else {
        work = work.then(async () => socket.write(await pg.execProtocolRaw(message))).catch((error) => socket.destroy(error))
      }
    }
  })
}

/** Starts the server. `seen` counts the TLS requests and lists the passwords that arrived. */
export async function startTlsPostgres({ cert, key, pg }) {
  const seen = { tlsRequests: 0, passwords: [] }
  const secureContext = tls.createSecureContext({ cert, key })
  const open = new Set()
  const server = net.createServer((raw) => {
    open.add(raw)
    raw.on('close', () => open.delete(raw))
    raw.on('error', () => {})
    raw.once('data', (first) => {
      // Like Neon, it refuses a client that does not ask for TLS.
      if (first.length !== 8 || first.readUInt32BE(4) !== SSL_REQUEST) return raw.destroy()
      seen.tlsRequests += 1
      raw.write('S')
      serve(new tls.TLSSocket(raw, { isServer: true, secureContext }), pg, seen)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const close = () => new Promise((resolve) => {
    server.close(resolve)
    for (const socket of open) socket.destroy()
  })
  return { port: server.address().port, seen, close }
}
