"""Expand a disposable atlas-import trial for navigation, never for import claims.

Start with an untouched 100K tagged trial. Each additional tree has fresh
identities and references the same immutable manifests. Run the Qt check
between steps, with the app closed before increasing the count again.
"""
import argparse
from pathlib import Path
import shutil
import sqlite3
import uuid


def require(ok, message):
    if not ok:
        raise ValueError(message)


def create(source, work):
    home = source / 'Home-v1'
    require(source.name.startswith('Garden-Trial-'), 'Expected an isolated trial')
    require(not (home / 'owner.lock').exists(), 'Close the trial first')
    require((home / 'objects').is_dir() and not any((home / 'objects').iterdir()),
            'Expected small packed originals only')
    require(shutil.disk_usage(work).free > 2 * 1024**3, 'Not enough space for a trial')
    for name in ('files.db-wal', 'objects.db-wal'):
        require(not (home / name).exists() or (home / name).stat().st_size == 0, 'Close the trial first')
    with sqlite3.connect((home / 'files.db').as_uri() + '?immutable=1') as db:
        require(db.execute("SELECT count(*) FROM cruxes").fetchone()[0] == 101036
                and db.execute("SELECT title FROM cruxes WHERE rowid=14").fetchone() == ('Expeditions',)
                and db.execute("SELECT count(*) FROM file_content_heads").fetchone()[0] == 100000,
                'Expected the 100K Expeditions fixture')
    trial = work / ('Garden-Trial-' + uuid.uuid4().hex[:10])
    trial.mkdir(mode=0o700)
    target = trial / 'Home-v1'
    target.mkdir()
    for name in ('files.version', 'objects.db', 'files.db'):
        wal = home / (name + '-wal')
        require(not wal.exists() or wal.stat().st_size == 0, 'Close the trial first')
        shutil.copyfile(home / name, target / name)
    (target / 'objects').mkdir()
    (trial / '.scale-atlas').write_text('Expeditions 100K\n')
    return trial


def grow(trial, copies):
    home = trial / 'Home-v1'
    path = home / 'files.db'
    require(trial.name.startswith('Garden-Trial-') and not home.is_symlink()
            and not path.is_symlink() and path.is_file()
            and (trial / '.scale-atlas').read_text() == 'Expeditions 100K\n',
            'Only expand a scratch copy created by this program')
    require(not (home / 'owner.lock').exists(), 'Close the trial first')
    with sqlite3.connect(path, timeout=0) as db:
        db.execute('PRAGMA cache_size=-65536')
        db.execute('PRAGMA temp_store=FILE')
        for _ in range(copies):
            db.execute('BEGIN EXCLUSIVE')
            n = db.execute('SELECT count(*) FROM file_content_heads').fetchone()[0]
            require(n % 100000 == 0 and 100000 <= n <= copies * 100000,
                    'Unexpected number of file records')
            if n == copies * 100000:
                db.commit()
                return
            require(shutil.disk_usage(trial).free > 12 * 1024**3,
                    'Not enough space for another tree and SQLite journal')
            # Give each synthetic batch a separate UUID prefix beyond 1.6M.
            # Bound random writes to the growing fixture's B-trees. The primary
            # 100K identities, file heads, graph shape and parent order stay intact.
            prefix = f'{n//100000:02x}' if n >= 1600000 else None
            db.execute('CREATE TEMP TABLE ids(old TEXT PRIMARY KEY, fresh TEXT UNIQUE)')
            db.execute("""INSERT INTO ids SELECT id,lower(coalesce(?,hex(randomblob(1)))||hex(randomblob(3))||'-'||hex(randomblob(2))
                ||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)
                ||'-'||hex(randomblob(6))) FROM cruxes WHERE rowid BETWEEN 14 AND 101036""", (prefix,))
            job = str(uuid.uuid4())
            db.execute("""INSERT INTO cruxes(id,slug,title,description,kind,author_id,home_id,meta,created,updated)
                SELECT i.fresh,i.fresh,CASE WHEN c.rowid=14 THEN ? ELSE replace(c.title,'Specimen ','Record ') END,
                replace(c.description,'Specimen ','Record '),c.kind,c.author_id,c.home_id,
                CASE WHEN c.kind='garden' THEN '{}' ELSE json_set(json_remove(c.meta,'$.tags'),
                    '$.files.job',?,'$.files.source',replace(json_extract(c.meta,'$.files.source'),'Specimen ','Record ')) END,
                c.created,c.updated FROM cruxes c JOIN ids i ON i.old=c.id
                WHERE c.rowid BETWEEN 14 AND 101036 ORDER BY c.rowid""",
                       (f'Archive {n//100000 + 1}', job))
            db.execute("""INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,meta,created,updated)
                SELECT lower(coalesce(?,hex(randomblob(1)))||hex(randomblob(3))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)
                ||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),
                coalesce(p.fresh,d.source_id),i.fresh,d.type,d.kind,d.author_id,d.home_id,d.meta,d.created,d.updated
                FROM ids i CROSS JOIN dimensions d ON d.target_id=i.old
                LEFT JOIN ids p ON p.old=d.source_id WHERE d.type='garden' AND d.kind='membership'""", (prefix,))
            require(db.execute('SELECT changes()').fetchone()[0] == 101023, 'Missing memberships')
            db.execute("""INSERT INTO file_content_heads(crux_id,format_version,root,revision)
                SELECT i.fresh,h.format_version,h.root,h.revision FROM ids i
                CROSS JOIN file_content_heads h ON h.crux_id=i.old""")
            require(db.execute('SELECT changes()').fetchone()[0] == 100000, 'Missing content heads')
            db.execute('DROP TABLE ids')
            db.commit()
            print(n + 100000, 'file records', path.stat().st_size, 'database bytes', flush=True)


def rare(trial):
    """Give a few late files synthetic extensions without changing any bytes."""
    home = trial / 'Home-v1'
    path = home / 'files.db'
    require(trial.name.startswith('Garden-Trial-') and not home.is_symlink()
            and not path.is_symlink() and path.is_file() and path.stat().st_nlink == 1
            and (trial / '.scale-atlas').read_text() == 'Expeditions 100K\n',
            'Expected a disposable scale copy')
    require(not (home / 'owner.lock').exists(), 'Close the trial first')
    with sqlite3.connect(path, timeout=0) as db:
        db.execute('BEGIN EXCLUSIVE')
        require(not db.execute("SELECT 1 FROM cruxes WHERE title LIKE '%.pdf' LIMIT 1").fetchone(),
                'Expected no PDF titles before this test')
        db.execute("""UPDATE cruxes SET title='After rain 9.pdf' WHERE rowid=(
            SELECT max(rowid) FROM cruxes WHERE title='After rain 9.txt'
        )""")
        require(db.execute('SELECT changes()').fetchone()[0] == 1, 'Missing test title')
        # A second PDF elsewhere makes the owner check the title and
        # anchor identity as well as the suffix.
        db.execute("""UPDATE cruxes SET title='Shelter 4.pdf' WHERE rowid=(
            SELECT min(rowid) FROM cruxes WHERE title='Shelter 4.txt'
        )""")
        require(db.execute('SELECT changes()').fetchone()[0] == 1, 'Missing early title')
        # Exercise two suffixes too short for trigrams. One has a late
        # second page. The other spans the library for cancellation tests.
        db.execute("""UPDATE cruxes SET title=substr(title,1,length(title)-3)||'c'
            WHERE rowid IN (SELECT rowid FROM cruxes WHERE title LIKE 'Last light %.txt'
                            ORDER BY rowid DESC LIMIT 33)""")
        require(db.execute('SELECT changes()').fetchone()[0] == 33, 'Missing late titles')
        db.execute("UPDATE cruxes SET title='Shelter 2.h' WHERE title='Shelter 2.txt'")
        require(db.execute('SELECT changes()').fetchone()[0] >= 900, 'Missing distributed titles')
        db.execute("""UPDATE cruxes SET title='Range marker.h' WHERE rowid IN (
            SELECT min(rowid) FROM cruxes WHERE title='Shelter 2.h'
            UNION ALL SELECT max(rowid) FROM cruxes WHERE title='Shelter 2.h'
        )""")
        require(db.execute('SELECT changes()').fetchone()[0] == 2, 'Missing separated titles')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trial', type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--create-in', type=Path)
    mode.add_argument('--files', type=int, choices=[100000, 200000, 400000, 800000, 1000000, 1600000,
                                                       3200000, 6400000, 10000000])
    mode.add_argument('--rare', action='store_true', help='Seed late display names after growing')
    args = parser.parse_args()
    if args.create_in:
        print(create(args.trial.resolve(), args.create_in.resolve()))
    elif args.rare:
        rare(args.trial.resolve())
    else:
        grow(args.trial.resolve(), args.files // 100000)
