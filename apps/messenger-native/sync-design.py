"""Regenerate the standalone color and icon resources from DayFlow sources."""
from pathlib import Path
import re,json
root=Path(__file__).resolve().parents[2]
assets=Path(__file__).resolve().parent/'assets'
themes=(root/'packages/tokens/generated/themes.css').read_text()
palette={}
for name in ['emberline-dark','emberline-light']:
    block=themes.split("[data-df-theme='"+name+"'] {")[1].split('}')[0]
    palette[name]={k:int(v,16) for k,v in re.findall(r'--df-([\w-]+): #([\da-fA-F]{6});',block)}
(assets/'colors.json').write_text(json.dumps(palette,indent=2)+'\n')
icons=(root/'apps/web/src/workspace/ui/Icon.tsx').read_text().split('const ICON_SHAPES:')[1]
shapes={}
for k in 'send search shield-check users x moon sun layers plus messages-square volume-2 volume-x check file-text arrow-left arrow-right copy refresh-cw user mic mic-off phone video play pause calendar-days paperclip download heart monitor maximize-2 minimize-2 minus key-round'.split():
    body=re.search(r"^  '?"+k+r"'?: (.*?)(?:,\n)",icons,re.S|re.M)[1]
    shapes[k]='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="black" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+body.strip('() \n').replace('<>','').replace('</>','')+'</svg>'
shapes['window']='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="black" fill="none" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="2.5"/></svg>'
(assets/'icons.json').write_text(json.dumps(shapes,indent=2)+'\n')
