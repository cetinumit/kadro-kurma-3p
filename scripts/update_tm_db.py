#!/usr/bin/env python3
"""
Builds compact Transfermarkt player & club databases from the open Transfermarkt dataset
(https://github.com/dcaribou/transfermarkt-datasets hosted on Cloudflare R2).
Usage:
  python scripts/update_tm_db.py              # rebuild from local scripts/raw/
  python scripts/update_tm_db.py --download   # download latest snapshots first, then rebuild
"""
import csv, gzip, json, os, re, subprocess, sys, time
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(ROOT, 'scripts', 'raw')
DATA_DIR = os.path.join(ROOT, 'data')
os.makedirs(RAW_DIR, exist_ok=True)
os.makedirs(DATA_DIR, exist_ok=True)

CDN_BASE = 'https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data'
FILES = ['clubs.csv.gz', 'players.csv.gz', 'transfers.csv.gz', 'appearances.csv.gz', 'game_lineups.csv.gz']

POS_NAME_TO_ID = {
    'goalkeeper': 1,
    'sweeper': 2,
    'centre-back': 3,
    'left-back': 4,
    'right-back': 5,
    'defensive midfield': 6,
    'central midfield': 7,
    'right midfield': 8,
    'left midfield': 9,
    'attacking midfield': 10,
    'left winger': 11,
    'right winger': 12,
    'second striker': 13,
    'centre-forward': 14,
    'defender': 3,
    'midfield': 7,
    'attack': 14,
}

LEAGUE_COMP_IDS = {
    'GB1','ES1','IT1','L1','FR1','TR1','NL1','PO1','BE1','SC1','GR1','RU1','UKR1','DK1',
    'GB2','ES2','IT2','L2','FR2','TR2','NL2','PO2','A1','C1','MLS1','BRA1','AR1N','SA1',
}
CONT_COMP_IDS = {'CL', 'EL', 'UCOL', 'ECL', 'UEFA', 'EPL', 'CLI', 'CSUD', 'CLQ', 'ELQ'}

def to_int(v):
    if not v:
        return 0
    try:
        return int(float(v))
    except Exception:
        return 0

def download_all():
    is_win = os.name == 'nt'
    curl_bin = 'curl.exe' if is_win else 'curl'
    for fn in FILES:
        dest = os.path.join(RAW_DIR, fn)
        print(f'Downloading {fn}...')
        cmd = [curl_bin, '-4'] + (['--ssl-no-revoke'] if is_win else []) + [
            '--max-time', '180', '-sS', '-L', f'{CDN_BASE}/{fn}', '-o', dest
        ]
        subprocess.run(cmd, check=True)
        print(f'  OK ({os.path.getsize(dest) // 1024} KB)')

def build():
    t0 = time.time()
    players = {}

    # 1. Read players.csv.gz
    print('Reading players.csv.gz...')
    with gzip.open(os.path.join(RAW_DIR, 'players.csv.gz'), 'rt', encoding='utf-8', errors='ignore') as f:
        for row in csv.DictReader(f):
            pid = (row.get('player_id') or '').strip()
            name = (row.get('name') or '').strip()
            if not pid or not name:
                continue
            sub_pos = (row.get('sub_position') or '').strip().lower()
            main_pos = (row.get('position') or '').strip().lower()
            pos_id = POS_NAME_TO_ID.get(sub_pos) or POS_NAME_TO_ID.get(main_pos) or 7
            last_s = to_int(row.get('last_season'))
            cur_club = (row.get('current_club_id') or '').strip()
            cur_club_name = (row.get('current_club_name') or '').strip()
            is_ret = last_s < 2025 or cur_club == '123'
            hmv = to_int(row.get('highest_market_value_in_eur'))
            pmv = round(hmv / 1_000_000, 1) if hmv > 0 else 0
            url = (row.get('url') or '').replace('https://www.transfermarkt.co.uk', '').replace('https://www.transfermarkt.com', '')
            if not url.startswith('/'):
                url = f'/x/profil/spieler/{pid}'

            players[pid] = {
                'id': pid,
                'n': name,
                'img': (row.get('image_url') or '').strip(),
                'u': url,
                'nat': (row.get('country_of_citizenship') or '').strip(),
                'ret': 1 if is_ret else 0,
                'ls': last_s,
                'cc': cur_club,
                'cn': cur_club_name,
                'pos': {pos_id},
                'mp': pos_id,
                'cl': set([cur_club] if cur_club and cur_club not in ('123', '515', '-1') else []),
                'c25': set([cur_club] if not is_ret and cur_club and cur_club not in ('123', '515', '-1') else []),
                's': {
                    'nc': to_int(row.get('international_caps')),
                    'ng': to_int(row.get('international_goals')),
                    'pmv': pmv,
                    'u25a': 0, 'u25ga': 0, 'e25ga': 0, 'l25ga': 0,
                    'clga': 0, 'cls': 0, 'cla': 0,
                    'tr1a': 0, 'tr1g': 0,
                    'yc': 0, 'ms': 0, 'cap': 0,
                    'ca': 0, 'cg': 0, 'la': 0, 'lg': 0, 'tg': 0,
                },
            }
    print(f'  Loaded {len(players)} players ({time.time()-t0:.1f}s)')

    # 2. Read transfers.csv.gz -> enrich complete club history!
    print('Reading transfers.csv.gz...')
    with gzip.open(os.path.join(RAW_DIR, 'transfers.csv.gz'), 'rt', encoding='utf-8', errors='ignore') as f:
        for row in csv.DictReader(f):
            pid = (row.get('player_id') or '').strip()
            p = players.get(pid)
            if not p:
                continue
            season = (row.get('transfer_season') or '').strip()
            for col in ('from_club_id', 'to_club_id'):
                cid = (row.get(col) or '').strip()
                if cid and cid not in ('123', '515', '-1', '0'):
                    p['cl'].add(cid)
                    if season in ('25/26', '26/27'):
                        p['c25'].add(cid)
    print(f'  Transfers merged ({time.time()-t0:.1f}s)')

    # 3. Read appearances.csv.gz -> exact match stats + CL game_id set!
    print('Reading appearances.csv.gz...')
    cl_game_ids = set()
    app_count = 0
    with gzip.open(os.path.join(RAW_DIR, 'appearances.csv.gz'), 'rt', encoding='utf-8', errors='ignore') as f:
        for row in csv.DictReader(f):
            app_count += 1
            pid = (row.get('player_id') or '').strip()
            p = players.get(pid)
            if not p:
                continue
            comp = (row.get('competition_id') or '').strip()
            dt = (row.get('date') or '').strip()
            cid = (row.get('player_club_id') or '').strip()
            gid = (row.get('game_id') or '').strip()
            g = to_int(row.get('goals'))
            a = to_int(row.get('assists'))
            yc = to_int(row.get('yellow_cards'))

            if cid and cid not in ('123', '515', '-1', '0'):
                p['cl'].add(cid)
                if dt >= '2025-07-01' and dt < '2026-07-01':
                    p['c25'].add(cid)

            st = p['s']
            st['yc'] += yc
            st['tg'] += g

            is_2526 = (dt >= '2025-07-01' and dt < '2026-07-01')

            if comp == 'CL':
                cl_game_ids.add(gid)
                st['cla'] += 1
                st['clga'] += g + a
                if is_2526:
                    st['u25a'] += a
                    st['u25ga'] += g + a
            elif comp == 'EL' and is_2526:
                st['e25ga'] += g + a

            if comp == 'TR1':
                st['tr1a'] += 1
                st['tr1g'] += g

            if comp in LEAGUE_COMP_IDS:
                st['la'] += 1
                st['lg'] += g
                if dt.startswith('2025-'):
                    st['l25ga'] += g + a

            if comp in CONT_COMP_IDS:
                st['ca'] += 1
                st['cg'] += g
    print(f'  Processed {app_count} appearances, {len(cl_game_ids)} CL games ({time.time()-t0:.1f}s)')

    # 4. Read game_lineups.csv.gz -> exact starting_lineup (CL starts), max shirt number, captaincy, played positions!
    print('Reading game_lineups.csv.gz...')
    lu_count = 0
    with gzip.open(os.path.join(RAW_DIR, 'game_lineups.csv.gz'), 'rt', encoding='utf-8', errors='ignore') as f:
        for row in csv.DictReader(f):
            lu_count += 1
            pid = (row.get('player_id') or '').strip()
            p = players.get(pid)
            if not p:
                continue
            ltype = (row.get('type') or '').strip()
            gid = (row.get('game_id') or '').strip()
            cid = (row.get('club_id') or '').strip()
            dt = (row.get('date') or '').strip()
            pos_str = (row.get('position') or '').strip().lower()
            num = to_int(row.get('number'))
            cap = to_int(row.get('team_captain'))

            if cid and cid not in ('123', '515', '-1', '0'):
                p['cl'].add(cid)
                if dt >= '2025-07-01' and dt < '2026-07-01':
                    p['c25'].add(cid)

            pos_id = POS_NAME_TO_ID.get(pos_str)
            if pos_id:
                p['pos'].add(pos_id)

            st = p['s']
            if 1 <= num <= 99 and num > st['ms']:
                st['ms'] = num

            if ltype == 'starting_lineup':
                if cap == 1:
                    st['cap'] += 1
                if gid in cl_game_ids:
                    st['cls'] += 1
    print(f'  Processed {lu_count} lineups ({time.time()-t0:.1f}s)')

    # 5. Merge clubs.csv.gz into data/clubs_db.json so every club in transfers/appearances is searchable!
    clubs_db_path = os.path.join(DATA_DIR, 'clubs_db.json')
    existing_clubs = json.load(open(clubs_db_path, encoding='utf-8')) if os.path.exists(clubs_db_path) else []
    club_map = {str(c['id']): c for c in existing_clubs}
    with gzip.open(os.path.join(RAW_DIR, 'clubs.csv.gz'), 'rt', encoding='utf-8', errors='ignore') as f:
        for row in csv.DictReader(f):
            cid = (row.get('club_id') or '').strip()
            nm = (row.get('name') or '').strip()
            lid = (row.get('domestic_competition_id') or '').strip()
            if not cid or not nm or cid in club_map:
                continue
            country_id = 174 if lid.startswith('TR') else 189 if lid.startswith('GB') else 157 if lid.startswith('ES') else 75 if lid.startswith('IT') else 40 if lid.startswith('L') else 50 if lid.startswith('FR') else 0
            club_map[cid] = {
                'id': cid,
                'name': nm,
                'leagueId': lid,
                'leagueName': lid,
                'countryId': country_id,
                'countryName': '',
                'logo': f'https://img.a.transfermarkt.technology/wappen/medium/{cid}.png',
            }
    with open(clubs_db_path, 'w', encoding='utf-8') as f:
        json.dump(list(club_map.values()), f, ensure_ascii=False)
    print(f'  Saved {len(club_map)} clubs -> data/clubs_db.json')

    # 6. Serialize compact tm_players.json.gz (keep all players with >=1 appearance OR >=1M market value OR >=1 nat cap)
    compact = []
    for p in players.values():
        st = p['s']
        if st['la'] == 0 and st['cla'] == 0 and st['nc'] == 0 and st['pmv'] < 0.5 and p['ls'] < 2024:
            continue
        # Compact stats: omit zero keys to keep gzip tiny!
        s_clean = {k: v for k, v in st.items() if v}
        s_clean['ccnt'] = len(p['cl'])
        compact.append({
            'id': p['id'],
            'n': p['n'],
            'img': p['img'],
            'u': p['u'],
            'nat': p['nat'],
            'ret': p['ret'],
            'cc': p['cc'],
            'cn': p['cn'],
            'mp': p['mp'],
            'pos': sorted(p['pos']),
            'cl': sorted(p['cl']),
            'c25': sorted(p['c25']),
            's': s_clean,
        })

    # Sort by fame/activity (highest market value + nat caps + league apps) so search ranks stars first!
    compact.sort(key=lambda x: (x['s'].get('pmv', 0) * 5 + x['s'].get('nc', 0) * 2 + x['s'].get('cla', 0) * 3 + x['s'].get('la', 0)), reverse=True)

    out_gz = os.path.join(DATA_DIR, 'tm_players.json.gz')
    payload = {
        'updatedAt': time.strftime('%Y-%m-%d'),
        'count': len(compact),
        'players': compact,
    }
    with gzip.open(out_gz, 'wt', encoding='utf-8', compresslevel=9) as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))

    sz_kb = os.path.getsize(out_gz) / 1024
    print(f'\nDONE in {time.time()-t0:.1f}s! Built {len(compact)} Transfermarkt players -> data/tm_players.json.gz ({sz_kb:.0f} KB)')

    # Quick sanity check on stars!
    by_id = {x['id']: x for x in compact}
    for pid, label in [('28003','Messi'), ('8198','CR7'), ('5023','Buffon'), ('566723','Olise'), ('382528','Kerem'), ('58088','Muslera'), ('17386','Hurriyet')]:
        x = by_id.get(pid)
        if x:
            print(f'  CHECK {label:9} ({pid}): {x["s"]}')
        else:
            print(f'  CHECK {label:9} ({pid}): NOT IN DB')

if __name__ == '__main__':
    if '--download' in sys.argv:
        download_all()
    build()
