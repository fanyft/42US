set -e
SP=/tmp/claude-0/-home-user-42US/e6300fb6-4250-5591-b980-bbcd7668611d/scratchpad
cd /home/user/42US && rm -rf $SP/v2dist && npx vite build --config v2/vite.config.ts --base ./ --outDir $SP/v2dist --emptyOutDir >/dev/null 2>&1
python3 - <<'PY'
import glob
sp='/tmp/claude-0/-home-user-42US/e6300fb6-4250-5591-b980-bbcd7668611d/scratchpad'
css=open(glob.glob(sp+'/v2dist/assets/*.css')[0]).read()
js=open(glob.glob(sp+'/v2dist/assets/*.js')[0]).read().replace('</script','<\\/script')
html=f'''<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Flowbuild 2</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
{css}
:root{{color-scheme:light}}
html,body{{height:100%;background:#f6f7fb}}
</style>
<div id="root"></div>
<script type="module">
{js}
</script>
'''
open(sp+'/flowbuild2.html','w').write(html)
print('inlined', len(html))
PY
