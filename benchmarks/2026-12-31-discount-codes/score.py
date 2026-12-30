# score.py <work folder> [run id...] [--save]: tokens, time, hidden tests, old tests and the broken-file check of each run.
# --save also copies the numbers and the code of the runs into results/.
import json,sys,os,re,subprocess,shutil,collections
B=os.path.dirname(os.path.abspath(__file__)); args=[a for a in sys.argv[1:] if a!='--save']; W=os.path.abspath(args.pop(0)); SAVE='--save' in sys.argv
def broken(d):
    """Exit codes of `show` with an unreadable codes file, for a cart without and with a code (0 is the good answer for the first)."""
    cli=lambda *a:subprocess.run(['node','src/cli.mjs',*a],cwd=d,capture_output=True,text=True)
    cli('a.json','add','MUG','2'); cli('b.json','add','MUG','2'); cli('b.json','apply','SPRING10'); open(d+'/data/discounts.json','w').write('[{ broken')
    a,b=cli('a.json','show'),cli('b.json','show'); say=lambda p:'works' if p.returncode==0 else 'crashes' if '    at ' in p.stderr else 'clear error'
    return say(a)+' / '+say(b)
def tap(d,f):
    o=subprocess.run(['node','--test','--test-reporter=tap',f],cwd=d,capture_output=True,text=True,timeout=60).stdout
    return re.findall(r'^\s*(not ok|ok) \d+ - (.*?)(?: #.*)?$',o,re.M)
rows=[]
for r in args or sorted(os.listdir(W+'/evidence')):
    e=f'{W}/evidence/{r}'; 
    if not os.path.exists(e+'/result.json'): print(r,'no result yet'); continue
    res=json.load(open(e+'/result.json')); c=collections.Counter()
    for x in open(e+'/events.jsonl'):
        v=json.loads(x)
        if v['type']=='session.step.ended':
            t=v['data']['tokens']; c['calls']+=1; c['fresh']+=t['input']+t['cache']['write']; c['cached']+=t['cache']['read']; c['out']+=t['output']+t['reasoning']
    t=f'{W}/score/{r}'; shutil.rmtree(t,ignore_errors=True); shutil.copytree(f'{W}/projects/{r}',t,ignore=shutil.ignore_patterns('.git','.maister3','.opencode'))
    for f in ('hidden','old'): shutil.copy(f'{B}/task/hidden-tests/{f}.test.mjs',t+'/test/zz-'+f+'.test.mjs')
    h=tap(t,'test/zz-hidden.test.mjs'); o=tap(t,'test/zz-old.test.mjs'); own=subprocess.run(['npm','test'],cwd=f'{W}/projects/{r}',capture_output=True,text=True).stdout
    n=lambda k:int((re.findall(rf'^ℹ {k} (\d+)',own,re.M) or ['-1'])[0])
    bad=[x[1][:44] for x in h+o if x[0]!='ok']
    # list prices per million, Claude Haiku class: the same formula for every arm, so only the ratio matters
    print(f"{r:12} {res['reason']:5} calls {c['calls']:4} fresh {c['fresh']/1e3:7.0f}k cached {c['cached']/1e6:6.2f}M out {c['out']/1e3:6.1f}k | {res['seconds']/60:5.1f} min forms {res['forms']} nudges {res['nudges']} | hidden {sum(x[0]=='ok' for x in h)}/{len(h)} old {sum(x[0]=='ok' for x in o)}/{len(o)} own pass {n('pass')} fail {n('fail')} | broken file {broken(t)} | bad {bad}")
    if SAVE:
        P=f'{W}/projects/{r}'; subprocess.run(['git','add','-AN','.'],cwd=P); open(f'{B}/results/code/{r}.patch','w').write(subprocess.run(['git','diff','--','src','test','README.md','data'],cwd=P,capture_output=True,text=True).stdout)
        shutil.copy(e+'/result.json',f'{B}/results/usage/{r}.json'); json.dump(dict(c),open(f'{B}/results/usage/{r}.totals.json','w'))
