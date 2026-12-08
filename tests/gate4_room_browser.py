from pathlib import Path
import argparse
import json
import tempfile
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--url', default='http://127.0.0.1:5585/game/')
parser.add_argument('--artifacts', default=str(Path(tempfile.gettempdir()) / 'g999-gate4-test'))
args = parser.parse_args()
out = Path(args.artifacts)
out.mkdir(parents=True, exist_ok=True)
ROOT = Path(__file__).resolve().parents[1]


def finish(page):
    for _ in range(50):
        nxt = page.locator('#nd-next')
        if not nxt.is_visible() or '点击继续' not in nxt.inner_text():
            return
        page.locator('#node-dialogue').click()
        page.wait_for_timeout(20)
    raise AssertionError('Dialogue failed to finish')


def wait_view(page, view):
    # 闸4与闸1/闸2/闸3一致，直接内嵌（无 iframe），诊断信息挂在主页面 window.Gate4Room3D 上
    page.wait_for_function(
        '(view) => window.Gate4Room3D?.ready && window.Gate4Room3D.active && window.Gate4Room3D.settled && window.Gate4Room3D.view === view',
        arg=view, timeout=60000)
    page.wait_for_timeout(180)
    return page.evaluate('''() => ({
        ready: window.Gate4Room3D.ready, active: window.Gate4Room3D.active,
        settled: window.Gate4Room3D.settled, view: window.Gate4Room3D.view,
        camera: window.Gate4Room3D.camera, frames: window.Gate4Room3D.frames,
    })''')


def marker(page, name):
    return page.locator(f'[data-gate4-anchor="{name}"]')


def verify_markers(page):
    data = page.locator('[data-gate4-anchor]').evaluate_all('els => els.map(el => { const r=el.getBoundingClientRect();const s=document.getElementById("node-stage").getBoundingClientRect();return {id:el.dataset.gate4Anchor,ready:el.dataset.positioned,inside:r.left>=s.left && r.right<=s.right && r.top>=s.top && r.bottom<=s.bottom,x:r.x,y:r.y,w:r.width,h:r.height}; })')
    assert data and all(m['ready'] == 'true' and m['inside'] for m in data), data
    obstacles = page.locator('.np-view-nav').evaluate_all('els=>els.map(el=>{const r=el.getBoundingClientRect();return {id:el.textContent,x:r.x,y:r.y,w:r.width,h:r.height};})')
    for i, a in enumerate(data):
        for b in data[i + 1:] + obstacles:
            overlaps = min(a['x'] + a['w'], b['x'] + b['w']) > max(a['x'], b['x']) and min(a['y'] + a['h'], b['y'] + b['h']) > max(a['y'], b['y'])
            assert not overlaps, f'Marker overlap: {a} / {b}'
    return data


with sync_playwright() as p:
    browser = p.chromium.launch(channel='msedge', headless=True)
    errors = []
    ctx = browser.new_context(viewport={'width': 1440, 'height': 1050})
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(args.url, wait_until='domcontentloaded')
    page.wait_for_function('!!window.Flow')
    assert page.locator('#gate4-model').count() == 0
    page.evaluate('Flow.enterNode("e_archive")')
    page.wait_for_selector('#node-stage[data-gate4="ready"]', timeout=60000)
    finish(page)
    poses = {}
    ids = {
        'hub': [],
        'north': ['mech1', 'npc_shiori_n', 'npc_lu_n'],
        'east': ['mech2', 'npc_qing_e', 'npc_lan_e'],
        'west': ['mech3', 'npc_shiori_w'],
        'south': ['mech4', 'npc_sanae_s', 'npc_lu_s', 'npc_lan_s'],
    }

    def inspect(view, prefix='', click=True):
        poses[view] = wait_view(page, view)
        page.screenshot(path=str(out / f'{prefix}{view}.png'))
        expected = set(ids[view] + (['door'] if view == 'hub' else []))
        actual = set(page.locator('[data-gate4-anchor]').evaluate_all('els=>els.map(e=>e.dataset.gate4Anchor)'))
        assert expected == actual
        if expected:
            verify_markers(page)
        if click:
            for name in ids[view]:
                marker(page, name).click()
                assert page.locator('#node-hotspots').evaluate('el=>el.inert')
                finish(page)
                assert not page.locator('#node-hotspots').evaluate('el=>el.inert')

    inspect('hub')
    assert page.locator('.np-view-nav').count() == 4
    for view, selector in [('north', '.np-view-nav-up'), ('hub', '.np-view-nav-down'),
                           ('east', '.np-view-nav-right'), ('hub', '.np-view-nav-left'),
                           ('west', '.np-view-nav-left'), ('hub', '.np-view-nav-right'),
                           ('south', '.np-view-nav-down'), ('hub', '.np-view-nav-up')]:
        page.locator(selector).click()
        inspect(view)
    assert len({tuple(pose['camera']['position']) for pose in poses.values()}) == 5

    # 快速连续切换视角，确保不会卡死
    page.locator('.np-view-nav-up').click()
    page.locator('.np-view-nav-down').click()
    page.locator('.np-view-nav-right').click()
    wait_view(page, 'east')
    verify_markers(page)

    # 离开场景后渲染应暂停，返回后恢复
    page.locator('#btn-node-flow').click()
    page.wait_for_timeout(400)
    paused = page.evaluate('window.Gate4Room3D.frames')
    page.wait_for_timeout(300)
    assert page.evaluate('window.Gate4Room3D.frames') == paused
    page.evaluate('Flow.enterNode("e_archive")')
    finish(page)
    wait_view(page, 'hub')
    assert page.locator('#gate4-model').count() == 1

    # 移动端视口
    page.set_viewport_size({'width': 430, 'height': 860})
    page.wait_for_timeout(350)
    inspect('hub', 'mobile-', False)
    for view, selector in [('north', '.np-view-nav-up'), ('hub', '.np-view-nav-down'),
                           ('east', '.np-view-nav-right'), ('hub', '.np-view-nav-left'),
                           ('west', '.np-view-nav-left'), ('hub', '.np-view-nav-right'),
                           ('south', '.np-view-nav-down')]:
        page.locator(selector).click()
        inspect(view, 'mobile-', False)
    page.locator('.np-view-nav-up').click()
    wait_view(page, 'hub')

    # 密码锁：错误 -> 正确（3801）
    marker(page, 'door').click()
    finish(page)
    page.wait_for_selector('#node-lock', state='visible')
    page.screenshot(path=str(out / 'mobile-lock.png'))
    for digit in '0000':
        page.locator('#kp-grid').get_by_role('button', name=digit, exact=True).click()
    page.locator('.kp-ok').click()
    assert page.locator('#kp-msg').inner_text()
    page.locator('#kp-close').click()
    marker(page, 'door').click()
    for digit in '3801':
        page.locator('#kp-grid').get_by_role('button', name=digit, exact=True).click()
    page.locator('.kp-ok').click()
    finish(page)
    assert '继续前进' in page.locator('#nd-next').inner_text()
    page.locator('#node-dialogue').click()
    page.wait_for_timeout(300)
    assert page.locator('#node-stage').get_attribute('data-gate4') is None
    assert not page.evaluate('window.Gate4Room3D.active')

    # 与其他闸共存：切到闸3，确认闸4完全休眠；再切回闸4
    page.evaluate('Flow.enterNode("e_dark")')
    finish(page)
    page.wait_for_function('window.Gate3Room3D?.ready')
    assert page.locator('#node-stage').get_attribute('data-gate3') == 'ready'
    assert page.locator('#node-stage').get_attribute('data-gate4') is None
    assert not page.evaluate('window.Gate4Room3D.active')
    page.evaluate('Flow.enterNode("e_archive")')
    finish(page)
    wait_view(page, 'hub')
    assert not page.evaluate('window.Gate3Room3D.active')

    page.emulate_media(reduced_motion='reduce')
    page.locator('.np-view-nav-up').click()
    wait_view(page, 'north')
    assert not errors, errors

    fallback = ctx.new_page()
    # 闸1/闸2/闸3/闸4 均已改为在主页面直接内嵌 3D（不再有子 iframe），
    # 因此只在顶层 frame 模拟 WebGL 不可用即可。
    fallback.add_init_script("if (window.top === window.self) { HTMLCanvasElement.prototype.getContext = () => null; }")
    fallback.goto(args.url, wait_until='domcontentloaded')
    fallback.wait_for_function('!!window.Flow')
    fallback.evaluate('Flow.enterNode("e_archive")')
    fallback.wait_for_selector('#node-stage[data-gate4="fallback"]', timeout=45000)
    finish(fallback)
    fallback.locator('.np-view-nav-up').click()
    marker(fallback, 'mech1').click()
    finish(fallback)
    assert not fallback.locator('#node-hotspots').evaluate('el=>el.inert')
    fallback.screenshot(path=str(out / 'fallback.png'))
    report = {'passed': True, 'views': poses, 'errors': errors,
              'checks': ['five_cameras', 'all_anchors', 'nav_graph', 'rapid_switch', 'dialogue_resume',
                         'mobile', 'wrong_and_correct_password', 'leave_pause', 'reentry', 'gate3_coexistence',
                         'reduced_motion', 'webgl_fallback']}
    (out / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'passed': True, 'checks': report['checks'], 'artifacts': str(out)}, ensure_ascii=True))
    browser.close()
