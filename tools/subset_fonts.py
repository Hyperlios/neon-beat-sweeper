"""Builds the web fonts from the original TTFs. Only characters the game shows are kept.

  uv run --with fonttools --with brotli python -I tools/subset_fonts.py <kanit_dir> <smiley_dir>

Sources: Kanit (github.com/cadsondemak/kanit) and Smiley Sans v2.0.1 (github.com/atelier-anchor/smiley-sans),
both OFL 1.1. "Smiley" is a Reserved Font Name, so the modified subset is renamed.
"""
import re
import sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parent.parent
kanit, smiley = Path(sys.argv[1]), Path(sys.argv[2])
sources = ('index.html', 'src/i18n.js', 'src/main.js', 'src/keys.js',
           'src/cover.js', 'src/engine.js', 'tools/cover.html')
text = ''.join((root / p).read_text('utf-8') for p in sources)
cjk = ''.join(sorted(set(re.findall(r'[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]', text))))
latin = ''.join(chr(c) for c in range(32, 127)) + '×·–—…•←↑→↓'


def build(source, out, chars, family, style):
    font = TTFont(source, recalcTimestamp=False)
    options = subset.Options(flavor='woff2', layout_features=['kern', 'liga', 'tnum', 'mark'], name_IDs=['*'], hinting=False, notdef_outline=True)
    s = subset.Subsetter(options)
    s.populate(text=chars)
    s.subset(font)
    full = f'{family} {style}'
    for n in list(font['name'].names):
        if n.nameID in (1, 16): n.string = family
        elif n.nameID in (2, 17): n.string = style
        elif n.nameID in (3, 4): n.string = full
        elif n.nameID == 6: n.string = full.replace(' ', '')
        elif n.nameID not in (0, 13, 14): font['name'].names.remove(n)
    font.flavor = 'woff2'
    font.save(root / 'fonts' / out)
    with TTFont(root / 'fonts' / out) as saved:
        missing = set(chars).difference(map(chr, saved.getBestCmap()))
        if missing:
            raise ValueError(f'{out} lacks {"".join(sorted(missing))}')
    print(out, (root / 'fonts' / out).stat().st_size, 'bytes', len(chars), 'chars')


(root / 'fonts').mkdir(exist_ok=True)
build(kanit / 'Kanit-BlackItalic.ttf', 'nbs-kanit-900i.woff2', latin, 'NBS Kanit', 'Black Italic')
build(kanit / 'Kanit-SemiBold.ttf', 'nbs-kanit-600.woff2', latin, 'NBS Kanit', 'SemiBold')
build(smiley / 'SmileySans-Oblique.ttf', 'nbs-display-cn.woff2', cjk, 'NBS Display CN', 'Regular')
