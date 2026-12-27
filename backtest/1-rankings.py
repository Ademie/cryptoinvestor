# Top coins as they were ranked at the start of each quarter (CoinMarketCap historical pages)
import datetime, subprocess, os
from concurrent.futures import ThreadPoolExecutor
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")); os.makedirs("cmc", exist_ok=True)
days=[]
for y in range(2019, datetime.date.today().year+1):
    for m in (1,4,7,10):
        x=datetime.date(y,m,1)
        while x.weekday()!=6: x+=datetime.timedelta(1)
        if x<datetime.date.today(): days.append(x.strftime("%Y%m%d"))
def get(d):
    if not os.path.exists(f"cmc/{d}.html"): subprocess.run(["curl","-sf","-m","60","--retry","2","-A","Mozilla/5.0","-o",f"cmc/{d}.html",f"https://coinmarketcap.com/historical/{d}/"],check=True)
with ThreadPoolExecutor(4) as ex: list(ex.map(get,days))
import json,glob,os,re
bad=re.compile(r'(wrapped|bridged|staked|usd\b|tether|dollar|-gold|gold$)',re.I); 
STABLE={'USDT','USDC','DAI','BUSD','TUSD','USDP','PAX','UST','USTC','FDUSD','USDE','USDS','PYUSD','GUSD','FRAX','HUSD','SUSD','EURC','USD1','WBTC','WETH','STETH','WSTETH','WBETH','WEETH','BTCB','CBBTC','LBTC','PAXG','XAUT','USDY','BUIDL','USDD','USDG','RLUSD','USDF','USYC','BFUSD','CETH','CDAI','CUSDC','HBTC','RENBTC','JITOSOL','MSOL','BNSOL','WBNB','XSGD'}
snaps={}
for f in sorted(glob.glob('cmc/*.html')):
    h=open(f).read(); i=h.find('id="__NEXT_DATA__"'); a=h.find('>',i)+1
    j=json.loads(json.loads(h[a:h.find('</script>',a)])['props']['initialState'])
    L=j['cryptocurrency']['listingHistorical']['data']; out=[]
    for c in L:
        if 'stablecoin' in (c.get('tags') or []) or c['symbol'].upper() in STABLE or bad.search(c['slug']): continue
        out.append(dict(id=c['id'],sym=c['symbol'].upper(),name=c['name'],slug=c['slug'],rank=c['cmcRank'],price=c['quote']['USD']['price'],added=c['dateAdded'][:10]))
    snaps[os.path.basename(f)[:8]]=out[:50]
json.dump(snaps,open('snaps.json','w'))
u={}
for d,L in snaps.items():
    for c in L: u.setdefault(c['id'],c['sym'])
json.dump(sorted(set(u.values())|{'LUNC','POL','S','A','IOTA','GRAM','TON','MATIC','FTM','EOS','RENDER','RNDR','SKY','MKR','XEC','BCHA','BSV','BCHSV','CRO','FLR'}),open('syms.json','w'))
print(len(snaps),'dates',len(u),'coins')
