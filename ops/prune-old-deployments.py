import json,subprocess,datetime,collections,os,sys
run=lambda args:subprocess.check_output(args,text=True).strip()
now=datetime.datetime.now(datetime.timezone.utc)
ids=run(['docker','ps','-a','-q']).split();containers=json.loads(run(['docker','inspect']+ids)) if ids else []
# Preserve the current deployment and three most recent stopped deployments per app.
keep=set();groups=collections.defaultdict(list)
for c in containers:
 name=c['Name'].lstrip('/')
 if name.startswith('mundo-sonoro-frontend'): groups['frontend'].append(c)
 elif name.startswith('mundo-sonoro-backoffice'): groups['backoffice'].append(c)
for group in groups.values():
 stopped=sorted([c for c in group if c['State']['Status']=='exited'],key=lambda c:c['Created'],reverse=True)
 keep.update(c['Id'] for c in stopped[:3])
remove=[]
for group in groups.values():
 for c in group:
  age=(now-datetime.datetime.fromisoformat(c['Created'].replace('Z','+00:00'))).total_seconds()
  if c['State']['Status']=='exited' and c['Id'] not in keep and age>72*3600 and not c['Mounts']:remove.append(c)
# Only application images older than 72h, with no container reference, are eligible.
refs={c['Image'] for c in containers if c not in remove}
images=json.loads(run(['docker','image','inspect']+run(['docker','image','ls','-q']).split()))
image_remove=[];seen=set()
for im in images:
 if im['Id'] in seen:continue
 seen.add(im['Id']);tags=im.get('RepoTags') or []
 if not tags or not all(t.startswith(('mundo-sonoro-frontend:','mundo-sonoro-backoffice:')) for t in tags):continue
 age=(now-datetime.datetime.fromisoformat(im['Created'].replace('Z','+00:00'))).total_seconds()
 if im['Id'] not in refs and age>72*3600:image_remove.append(im)
plan={'containers':[{'id':c['Id'],'name':c['Name']} for c in remove],'images':[{'id':im['Id'],'tags':im['RepoTags']} for im in image_remove]}
print(json.dumps({'apply':'--apply' in sys.argv,'containers':len(remove),'images':len(image_remove),'preserved_rollback_containers':len(keep)}))
if '--apply' in sys.argv:
 os.makedirs('/var/lib/mundo-sonoro-ops/retention',mode=0o700,exist_ok=True)
 p='/var/lib/mundo-sonoro-ops/retention/plan-'+now.strftime('%Y%m%dT%H%M%SZ')+'.json'
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'w') as f:json.dump(plan,f)
 for c in remove: subprocess.run(['docker','rm',c['Id']],stdout=subprocess.DEVNULL,check=True)
 removed=0
 for im in image_remove:
  result=subprocess.run(['docker','image','rm',im['Id']],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  if result.returncode==0:removed+=1
 print(json.dumps({'removed_containers':len(remove),'removed_images':removed,'plan':p}))
else:print(json.dumps(plan))
