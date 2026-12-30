import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { basename } from 'node:path'
import { createInterface } from 'node:readline'

// No network, Docker log driver, host keyring, shared writable mount or public
// test server. An anonymous pipe carries loopback requests to the actual Fastify
// test fixture. Only test step names and exit codes may reach test diagnostics.
const exercise = String.raw`
import base64, http.server, json, os, re, shutil, subprocess, sys, tarfile, threading
from pathlib import Path
lock=threading.Lock()
def rpc(payload):
    with lock:
        print(json.dumps(payload),flush=True)
        return json.loads(sys.stdin.readline())
class Bridge(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        size=int(self.headers.get('Content-Length',0))
        assert size<1024*1024
        response=rpc(dict(type='http',url=self.path,method=self.command,
                          headers={k.lower():v for k,v in self.headers.items()},
                          body=base64.b64encode(self.rfile.read(size)).decode()))
        self.send_response(response['status'])
        for key,value in response['headers'].items(): self.send_header(key,value)
        data=base64.b64decode(response['body'])
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    do_POST=do_GET
origin,name,project,other,storage=sys.argv[1:]
server=http.server.HTTPServer(('127.0.0.1',int(origin.split(':')[-1])),Bridge)
threading.Thread(target=server.serve_forever,daemon=True).start()
home=Path(os.environ['HOME'])
home.mkdir(mode=0o700)
os.chdir(home)
if storage=='secret-service':
    runtime=home/'runtime'
    runtime.mkdir(mode=0o700)
    os.environ.update(DISPLAY=':77',XDG_RUNTIME_DIR=str(runtime))
    unlock=subprocess.run(['gnome-keyring-daemon','--unlock','--components=secrets'],
                          input=os.urandom(12).hex().encode(),capture_output=True,timeout=15)
    assert unlock.returncode==0
source=Path('/input')/name
exe=home/'bin'/'orbit'
if name.endswith('.tar.gz'):
    with tarfile.open(source) as tar:
        executable=tar.getmember('bin/orbit')
        assert executable.isfile() and executable.mode==0o755
        tar.extract(executable,home,filter='data')
else:
    exe.parent.mkdir()
    shutil.copyfile(source,exe)
    exe.chmod(0o755)
config=home/'.config'/'orbit'
saved=config/'accounts.v1'
def run(*args,exit=0,approval=None,**env):
    rpc(dict(type='step',name=args[0]+' '+(args[1] if len(args)>1 else '')+' expect '+str(exit)))
    proc=subprocess.Popen([exe,*args,'--json'],env={**os.environ,**env},
        stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    if approval:
        prompt=proc.stderr.readline()
        assert not re.search(rb'(?:orb|odc)_[A-Za-z0-9_-]{43}',prompt)
        assert rpc(dict(type='approve',project=approval,challenge=json.loads(prompt)))['ok']
    text,hints=proc.communicate(timeout=20)
    assert not hints and not re.search(rb'(?:orb|odc)_[A-Za-z0-9_-]{43}',text)
    result=json.loads(text)
    if proc.returncode!=exit:
        rpc(dict(type='exit',code=proc.returncode))
        raise ValueError('Unexpected exit code')
    assert result['ok']==(exit==0)
    return result['data' if not exit else 'error']
status=('auth','status')
assert run('--version')['version']
help_text=run('--help',LANG='zh_CN.UTF-8')['help']
assert 'file download' in help_text and not re.search(r'[\u4e00-\u9fff]',help_text)
assert 'Check command' in run('invalid',exit=2,LANG='zh_CN.UTF-8')['message']
missing=run(*status,exit=3)
assert missing['code']=='NOT_LOGGED_IN' and 'orbit login' in missing['message']
def login(pid):
    return run('login','--server',origin,'--no-browser',approval=pid)
if storage=='secret-service':
    # A configured, unavailable keyring must not downgrade to plaintext.
    run('login','--server',origin,'--no-browser',approval=project,exit=7,DBUS_SESSION_BUS_ADDRESS='unix:path=/missing')
    assert not saved.exists()
identity=login(project)
assert identity['storage']==storage and identity['project']['id']==int(project)
assert config.stat().st_mode&0o7777==0o700 and config.stat().st_uid==1000
assert saved.stat().st_mode&0o7777==0o600 and saved.stat().st_uid==1000
if storage=='secret-service':
    assert re.fullmatch(b'orbit-keyring-v1:[a-f0-9]{32}',saved.read_bytes())
    run(*status,exit=7,DBUS_SESSION_BUS_ADDRESS='unix:path=/missing')
else:
    assert identity['storageNotice']
    assert json.loads(saved.read_bytes())['version']==1
assert run(*status)['user']==identity['user']
run('me',exit=2,ORBIT_URL='',ORBIT_API_TOKEN='')
run('me',exit=3,ORBIT_URL=origin,ORBIT_API_TOKEN='')
run('inbox','--project',project)
login(other)
assert len(run('projects')['items'])==2
assert run('use',project)['project']['id']==int(project)
assert list(config.iterdir())==[saved]
run('inbox','--project',other,exit=4)
target=home/'other'
target.symlink_to(config)
run(*status,ORBIT_CLI_CONFIG_DIR=str(target),exit=7)
target.unlink()
target.hardlink_to(saved)
run(*status,exit=7)
target.unlink()
saved.rename(target)
saved.symlink_to(target)
run(*status,exit=7)
saved.unlink()
target.rename(saved)
saved.chmod(0o644)
run(*status,exit=7)
saved.chmod(0o600)
config.chmod(0o755)
run(*status,exit=7)
config.chmod(0o700)
run(*status)
sample=home/('海报 50% +# 🪐.'+storage+'.opaque')
sample.write_bytes(b'\0Orbit\0\xff')
uploaded=run('file','upload',str(sample))
version=run('file','versions',str(uploaded['id']))['versionId']
savedFile=run('file','download',str(uploaded['id']),'--version',str(version),'--dir',str(home/'download'))
download=Path(savedFile['path'])
assert download.name==sample.name and download.read_bytes()==sample.read_bytes()
run('logout')
run(*status,exit=3)
run('use',other)
run('logout')
assert not saved.exists()
rpc(dict(type='done',agent=identity['agent']['id'],file=uploaded['id']))
`

export async function linux({ f, p, q, owner, approve, exe, image }) {
  const mode = image ? 'secret-service' : 'file'
  const entry = image ? ['dbus-run-session', '--'] : []
  const child = spawn(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      '--network',
      'none',
      '--read-only',
      '--log-driver',
      'none',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--user',
      '1000:1000',
      '--tmpfs',
      '/work:rw,exec,mode=1777',
      '--tmpfs',
      '/tmp:rw,noexec,mode=1777',
      '--env',
      'HOME=/work/user',
      '--mount',
      'type=bind,source=' + exe + ',target=/input/' + basename(exe) + ',readonly',
      image || 'python:3.11-slim-bookworm',
      ...entry,
      'python',
      '-u',
      '-c',
      exercise,
      f.address,
      basename(exe),
      String(p),
      String(q),
      mode,
    ],
    { windowsHide: true, timeout: 90000 },
  )
  const closed = once(child, 'close')
  child.stderr.resume()
  child.stdin.on('error', () => {})
  const approvals = new Map([p, q].map((id) => [String(id), approve(owner, id)]))
  let step = 'starting isolated container',
    result
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      let message
      try {
        message = JSON.parse(line)
      } catch {
        throw Error('Invalid test response')
      }
      let answer = { ok: true }
      switch (message.type) {
        case 'step':
          step = message.name
          break
        case 'exit':
          step += ' got ' + message.code
          break
        case 'http': {
          const { url, method, headers, body } = message
          assert.ok(/^\/api\/(device\/(code|token|revoke)$|v1\/)/.test(url))
          assert.ok(!headers.cookie && !headers['x-orbit'] && !headers['x-orbit-user'])
          assert.equal(headers.host, new URL(f.address).host)
          const reply = await f.inject({
            method,
            url,
            headers,
            payload: body ? Buffer.from(body, 'base64') : undefined,
          })
          const allowed = ['content-type', 'content-disposition', 'x-request-id', 'idempotent-replay']
          answer = {
            status: reply.statusCode,
            headers: Object.fromEntries(
              allowed.flatMap((k) => (reply.headers[k] ? [[k, reply.headers[k]]] : [])),
            ),
            body: reply.rawPayload.toString('base64'),
          }
          break
        }
        case 'approve':
          await approvals.get(message.project)(message.challenge)
          break
        case 'done':
          result = message
          break
        default:
          throw Error('Unknown test step')
      }
      child.stdin.write(JSON.stringify(answer) + '\n')
    }
    const [code] = await closed
    assert.equal(code, 0, 'Linux ' + mode + ' test stopped at ' + step)
    assert.ok(result, 'no Linux test result')
    const [grant] = (
      await f.db.query(
        'SELECT revoked IS NOT NULL AS revoked FROM agent_grants WHERE id=$1 AND device_issued',
        [result.agent],
      )
    ).rows
    assert.equal(grant.revoked, true)
    // Includes the first failed keyring save, which must also revoke its new grant.
    const { rows } = await f.db.query(
      'SELECT id FROM agent_grants WHERE device_issued AND revoked IS NULL',
    )
    assert.equal(rows.length, 0)
    const entries = (await owner('/projects/' + p + '/files')).entries
    assert.ok(
      entries.some(
        (item) => item.id === result.file && item.name === '海报 50% +# 🪐.' + mode + '.opaque',
      ),
    )
  } finally {
    if (child.exitCode == null) child.kill()
  }
}
