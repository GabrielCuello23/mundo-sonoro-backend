'use strict';
// Host-side operations. Secrets stay in Docker's existing environment or in a private key file.
const { spawn } = require('node:child_process');
const { createCipheriv, createHash, randomBytes } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const configPath = process.env.OPS_CONFIG_FILE || '/etc/mundo-sonoro/ops.env';
const stateDir = '/var/lib/mundo-sonoro-ops';
const backupDir = '/var/backups/mundo-sonoro';

const containerProgram = `
const op=process.env.OPS_COMMAND;
(async()=>{
 if(op==='email') {
  if(!process.env.RESEND_API_KEY||!process.env.EMAIL_FROM) throw new Error('Email configuration missing');
  const response=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.EMAIL_FROM,to:[process.env.OPS_ALERT_EMAIL],subject:process.env.OPS_EMAIL_SUBJECT,text:process.env.OPS_EMAIL_TEXT})});
  const data=await response.json();if(!response.ok)throw new Error('Email provider rejected request: '+response.status);
  console.log(JSON.stringify({accepted:true,id:data.id}));return;
 }
 if(op==='email-status') {
  const response=await fetch('https://api.resend.com/emails/'+process.env.OPS_EMAIL_ID,{signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY}});
  const data=await response.json();if(!response.ok)throw new Error('Email status rejected: '+response.status);
  console.log(JSON.stringify({lastEvent:data.last_event}));return;
 }
 const {S3Client,PutObjectCommand,HeadObjectCommand,GetObjectCommand,CopyObjectCommand}=require('@aws-sdk/client-s3');
 const s3=new S3Client({region:'auto',endpoint:process.env.R2_ENDPOINT,forcePathStyle:true,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY}});
 const common={Bucket:process.env.R2_BUCKET,Key:process.env.OPS_OBJECT_KEY};
 if(op==='audit') {
  const chunks=[];let length=0;for await(const chunk of process.stdin){length+=chunk.length;if(length>10*1024*1024)throw new Error('Manifest too large');chunks.push(chunk);}
  const manifest=JSON.parse(Buffer.concat(chunks).toString());let bytes=0;
  for(const entry of manifest) {
   if(!entry.backupKey.startsWith('operations-backups/objects/'))throw new Error('Invalid backup key');
   const object=await s3.send(new GetObjectCommand({Bucket:common.Bucket,Key:entry.backupKey}));
   const hash=require('node:crypto').createHash('md5');let size=0;
   for await(const chunk of object.Body){size+=chunk.length;hash.update(chunk);}
   const expected=entry.etag.replace(/"/g,'');
   if(size!==entry.size||(/^[a-f0-9]{32}$/.test(expected)&&hash.digest('hex')!==expected))throw new Error('Restored object differs from original');
   bytes+=size;
  }
  console.log(JSON.stringify({verifiedAssets:manifest.length,verifiedBytes:bytes}));s3.destroy();return;
 }
 if(op==='objects') {
  const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
  let assets;try{assets=await db.fileAsset.findMany({where:{status:'READY'},select:{id:true,objectKey:true,sizeBytes:true}});}finally{await db.$disconnect();}
  const manifest=[];let copied=0;
  for(const asset of assets) {
   if(asset.objectKey.startsWith('operations-backups/'))throw new Error('Invalid source prefix');
   const source=await s3.send(new HeadObjectCommand({Bucket:common.Bucket,Key:asset.objectKey}));
   if(source.ContentLength!==asset.sizeBytes)throw new Error('Original size differs from file asset');
   const fingerprint=require('node:crypto').createHash('sha256').update(asset.objectKey+'\\0'+source.ETag).digest('hex');
   const backupKey='operations-backups/objects/'+fingerprint;
   try{const existing=await s3.send(new HeadObjectCommand({Bucket:common.Bucket,Key:backupKey}));if(existing.ContentLength!==asset.sizeBytes)throw new Error('Existing object backup size mismatch');}
   catch(error){if(error.$metadata?.httpStatusCode!==404)throw error;await s3.send(new CopyObjectCommand({Bucket:common.Bucket,Key:backupKey,CopySource:common.Bucket+'/'+asset.objectKey.split('/').map(encodeURIComponent).join('/'),CopySourceIfMatch:source.ETag,MetadataDirective:'COPY'}));copied++;}
   manifest.push({assetId:asset.id,sourceKey:asset.objectKey,backupKey,size:source.ContentLength,etag:source.ETag});
  }
  console.log(JSON.stringify({assets:manifest,copied}));s3.destroy();return;
 }
 if(!common.Key?.startsWith('operations-backups/'))throw new Error('Invalid backup prefix');
 if(op==='put') {
  await s3.send(new PutObjectCommand({...common,Body:process.stdin,ContentLength:Number(process.env.OPS_OBJECT_SIZE),ContentType:'application/octet-stream',Metadata:{sha256:process.env.OPS_OBJECT_SHA256,encrypted:'aes-256-gcm'}}));
  const head=await s3.send(new HeadObjectCommand(common));
  if(head.ContentLength!==Number(process.env.OPS_OBJECT_SIZE)||head.Metadata?.sha256!==process.env.OPS_OBJECT_SHA256)throw new Error('Backup verification failed');
  console.log(JSON.stringify({stored:true,size:head.ContentLength}));
 } else if(op==='get') {
  const object=await s3.send(new GetObjectCommand(common));
  await require('node:stream/promises').pipeline(object.Body,process.stdout);
 } else throw new Error('Unsupported operation');
 s3.destroy();
})().catch(e=>{console.error(e.name+': '+e.message);process.exitCode=1;});`;

async function config() {
  const raw = await fs.readFile(configPath, 'utf8');
  return Object.fromEntries(
    raw
      .split('\n')
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1).trim()];
      }),
  );
}
function child(command, args) {
  const process = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let error = '';
  process.stderr.on('data', (part) => {
    error = (error + part).slice(-1000);
  });
  process.finished = new Promise((resolve, reject) => {
    process.on('error', reject);
    process.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} failed (${code}): ${error}`)),
    );
  });
  // Prevent a rejected exit from becoming unhandled while a stream is still draining.
  process.finished.catch(() => {});
  return process;
}
async function bridge(cfg, op, extra = {}, input, output) {
  const env = { OPS_COMMAND: op, ...extra };
  const args = [
    'exec',
    '-i',
    ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    cfg.API_CONTAINER || 'mundo-sonoro-backend-api-1',
    'node',
    '-e',
    containerProgram,
  ];
  const process = child('docker', args);
  let result = '';
  const tasks = [process.finished];
  if (input) tasks.push(pipeline(input, process.stdin));
  else process.stdin.end();
  if (output) tasks.push(pipeline(process.stdout, output));
  else
    process.stdout.on('data', (bytes) => {
      result += bytes;
    });
  await Promise.all(tasks);
  return result.trim() ? JSON.parse(result) : undefined;
}
async function email(cfg, subject, text) {
  if (!cfg.OPS_ALERT_EMAIL) throw new Error('Alert recipient missing');
  return bridge(cfg, 'email', {
    OPS_ALERT_EMAIL: cfg.OPS_ALERT_EMAIL,
    OPS_EMAIL_SUBJECT: subject,
    OPS_EMAIL_TEXT: text,
  });
}
async function digest(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}
async function backup(cfg) {
  await fs.mkdir(backupDir, { recursive: true, mode: 0o700 });
  const key = await fs.readFile(cfg.BACKUP_KEY_FILE || '/etc/mundo-sonoro/backup.key');
  if (key.length !== 32) throw new Error('Invalid backup encryption key');
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const filename = `mundo-sonoro-${timestamp}.dump.enc`;
  const partial = path.join(backupDir, filename + '.partial');
  const final = path.join(backupDir, filename);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const dump = child('docker', [
    'exec',
    cfg.POSTGRES_CONTAINER || 'mundo-sonoro-postgres',
    'sh',
    '-c',
    'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom',
  ]);
  dump.stdin.end();
  try {
    await fs.writeFile(partial, Buffer.concat([Buffer.from('MSBACKUP1'), iv]), {
      mode: 0o600,
      flag: 'wx',
    });
    await Promise.all([
      pipeline(dump.stdout, cipher, createWriteStream(partial, { flags: 'a', mode: 0o600 })),
      dump.finished,
    ]);
    await fs.appendFile(partial, cipher.getAuthTag());
    const size = (await fs.stat(partial)).size;
    if (size < 100) throw new Error('Empty backup');
    const sha256 = await digest(partial);
    const objectKey = `operations-backups/postgres/${filename}`;
    await bridge(
      cfg,
      'put',
      { OPS_OBJECT_KEY: objectKey, OPS_OBJECT_SIZE: String(size), OPS_OBJECT_SHA256: sha256 },
      createReadStream(partial),
    );
    const objectSnapshot = await bridge(cfg, 'objects');
    const manifestIv = randomBytes(12);
    const manifestCipher = createCipheriv('aes-256-gcm', key, manifestIv);
    const manifestBytes = Buffer.concat([
      Buffer.from('MSBACKUP1'),
      manifestIv,
      manifestCipher.update(JSON.stringify(objectSnapshot.assets)),
      manifestCipher.final(),
      manifestCipher.getAuthTag(),
    ]);
    const manifestPath = path.join(backupDir, filename + '.manifest.enc');
    await fs.writeFile(manifestPath, manifestBytes, { mode: 0o600 });
    const manifestObjectKey = `operations-backups/manifests/${filename}.manifest.enc`;
    await bridge(
      cfg,
      'put',
      {
        OPS_OBJECT_KEY: manifestObjectKey,
        OPS_OBJECT_SIZE: String(manifestBytes.length),
        OPS_OBJECT_SHA256: await digest(manifestPath),
      },
      createReadStream(manifestPath),
    );
    await fs.rename(partial, final);
    const metadata = {
      at: new Date().toISOString(),
      objectKey,
      filename,
      size,
      sha256,
      manifestObjectKey,
      assets: objectSnapshot.assets.length,
      copiedAssets: objectSnapshot.copied,
    };
    await fs.writeFile(path.join(backupDir, 'latest.json.tmp'), JSON.stringify(metadata) + '\n', {
      mode: 0o600,
    });
    await fs.rename(path.join(backupDir, 'latest.json.tmp'), path.join(backupDir, 'latest.json'));
    console.log(JSON.stringify({ event: 'mundo_sonoro_backup', ok: true, ...metadata }));
  } catch (error) {
    dump.kill('SIGTERM');
    await fs.rm(partial, { force: true });
    throw error;
  }
}
async function probe(cfg) {
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 });
  const problems = [];
  for (const endpoint of ['health/live', 'health']) {
    try {
      const response = await fetch(`${cfg.API_BASE_URL.replace(/\/$/, '')}/${endpoint}`, {
        signal: AbortSignal.timeout(12000),
      });
      const data = await response.json();
      if (!response.ok || data.status !== 'ok') throw new Error('unavailable');
    } catch {
      problems.push(`API ${endpoint} no disponible`);
    }
  }
  const disk = await fs.statfs('/');
  if (disk.bavail / disk.blocks < 0.05 || disk.bavail * disk.bsize < 512 * 1024 * 1024)
    problems.push('Disco con menos del 5% libre o 512 MiB disponibles');
  const inspect = child('docker', [
    'inspect',
    '--format',
    '{{.State.Health.Status}}',
    cfg.CLAMAV_CONTAINER || 'mundo-sonoro-clamav',
  ]);
  inspect.stdin.end();
  let status = '';
  inspect.stdout.on('data', (part) => {
    status += part;
  });
  try {
    await inspect.finished;
    if (status.trim() !== 'healthy') problems.push('ClamAV no está healthy');
  } catch {
    problems.push('No se pudo comprobar ClamAV');
  }
  try {
    const latest = JSON.parse(await fs.readFile(path.join(backupDir, 'latest.json'), 'utf8'));
    if (Date.now() - Date.parse(latest.at) > 36 * 3600000)
      problems.push('Backup de Mundo Sonoro con más de 36 horas');
  } catch {
    problems.push('No existe backup verificado de Mundo Sonoro');
  }
  console.log(JSON.stringify({ event: 'mundo_sonoro_probe', ok: !problems.length, problems }));
  if (!problems.length) return;
  const stateFile = path.join(stateDir, 'last-alert.json');
  let last = 0;
  try {
    last = JSON.parse(await fs.readFile(stateFile, 'utf8')).at;
  } catch {}
  if (Date.now() - last < 3600000) return;
  await email(cfg, 'Alerta operativa de Mundo Sonoro', problems.join('\n'));
  await fs.writeFile(stateFile, JSON.stringify({ at: Date.now() }), { mode: 0o600 });
}
(async () => {
  const cfg = await config();
  const command = process.argv[2];
  if (command === 'backup') return backup(cfg);
  if (command === 'probe') return probe(cfg);
  if (command === 'test-alert')
    return console.log(
      JSON.stringify(
        await email(
          cfg,
          'Prueba de alerta de Mundo Sonoro',
          'Esta es una prueba autorizada de las alertas operativas de Mundo Sonoro. La entrega de este mensaje confirma el canal de correo; no se realizaron cobros ni cambios en compras.',
        ),
      ),
    );
  if (command === 'email-status')
    return console.log(
      JSON.stringify(await bridge(cfg, 'email-status', { OPS_EMAIL_ID: process.argv[3] })),
    );
  if (command === 'audit')
    return console.log(JSON.stringify(await bridge(cfg, 'audit', {}, process.stdin)));
  if (command === 'download' || command === 'download-manifest') {
    const latest = JSON.parse(await fs.readFile(path.join(backupDir, 'latest.json'), 'utf8'));
    return bridge(
      cfg,
      'get',
      {
        OPS_OBJECT_KEY:
          process.argv[3] ||
          (command === 'download-manifest' ? latest.manifestObjectKey : latest.objectKey),
      },
      undefined,
      process.stdout,
    );
  }
  if (command === 'cache-cleanup-failure')
    return email(
      cfg,
      'Falló la limpieza de caché de Mundo Sonoro',
      'La limpieza de caché de compilación terminó con error. Revisar journalctl -u mundo-sonoro-cache-cleanup.service. No se eliminaron datos de la aplicación mediante este servicio.',
    );
  if (command === 'backup-failure')
    return email(
      cfg,
      'Falló el respaldo de Mundo Sonoro',
      'El servicio de respaldo terminó con error. Revisar journalctl -u mundo-sonoro-backup.service.',
    );
  throw new Error('Use backup, probe, test-alert, email-status, download or backup-failure');
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
