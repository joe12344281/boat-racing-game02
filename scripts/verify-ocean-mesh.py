#!/usr/bin/env python3
"""Verify circular fog-bounded ocean mesh vertex/triangle reduction and visuals via Playwright."""

import os
import subprocess
import sys
import time
from playwright.sync_api import sync_playwright

BASELINE_OCEAN_VERTICES = 161 * 161  # 25,921 from PlaneGeometry(1400, 1400, 160, 160)
BASELINE_OCEAN_TRIANGLES = 160 * 160 * 2  # 51,200

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCREENSHOT_DIR = os.environ.get("SCREENSHOT_DIR", "/tmp")
PORT = int(os.environ.get("VERIFY_PORT", "5181"))


def main() -> int:
    server = subprocess.Popen(
        ["npx", "vite", "--port", str(PORT), "--strictPort"],
        cwd=REPO_ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    time.sleep(2.5)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            )
            page = browser.new_page(viewport={"width": 1280, "height": 720})
            errors: list[str] = []
            page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
            page.on(
                "console",
                lambda msg: errors.append(f"console.{msg.type}: {msg.text}")
                if msg.type == "error"
                else None,
            )

            page.goto(f"http://localhost:{PORT}", wait_until="domcontentloaded")
            page.wait_for_timeout(1500)

            stats = page.evaluate("() => window.__HYDRO_VELOCE_STATS__?.()")
            if not stats:
                print("FAIL: __HYDRO_VELOCE_STATS__ not available", file=sys.stderr)
                return 1

            ocean_verts = stats["oceanVertices"]
            ocean_tris = stats["oceanTriangles"]
            render_tris = stats["renderTriangles"]
            fog_near = stats["fogNear"]
            fog_far = stats["fogFar"]

            vert_reduction_pct = (1.0 - ocean_verts / BASELINE_OCEAN_VERTICES) * 100.0
            tri_reduction_pct = (1.0 - ocean_tris / BASELINE_OCEAN_TRIANGLES) * 100.0

            print(f"Ocean vertices: {ocean_verts:,} (baseline {BASELINE_OCEAN_VERTICES:,}, -{vert_reduction_pct:.2f}%)")
            print(f"Ocean triangles: {ocean_tris:,} (baseline {BASELINE_OCEAN_TRIANGLES:,}, -{tri_reduction_pct:.2f}%)")
            print(f"renderer.info.render.triangles: {render_tris:,}")
            print(f"Fog range: near={fog_near}m, far={fog_far}m")

            assert fog_near == 180 and fog_far == 480, f"Unexpected fog range: {fog_near}, {fog_far}"
            assert tri_reduction_pct > 50.0, f"Expected >50% triangle reduction, got {tri_reduction_pct:.2f}%"
            assert vert_reduction_pct > 50.0, f"Expected >50% vertex reduction, got {vert_reduction_pct:.2f}%"
            assert render_tris > ocean_tris, f"Expected total render triangles ({render_tris}) > ocean triangles ({ocean_tris})"
            assert render_tris < BASELINE_OCEAN_TRIANGLES, (
                f"Expected total render triangles ({render_tris}) < baseline ocean-only triangles ({BASELINE_OCEAN_TRIANGLES})"
            )

            # Capture menu screenshot
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, "trimmed-menu.png"))

            # Start race and capture chase camera
            page.click("#btn-start")
            page.wait_for_timeout(1200)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, "trimmed-chase.png"))

            # Switch to overhead camera (chase -> close -> overhead)
            page.keyboard.press("KeyC")
            page.wait_for_timeout(300)
            page.keyboard.press("KeyC")
            page.wait_for_timeout(800)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, "trimmed-overhead.png"))

            # Switch back to chase camera, wait for countdown to finish, and race with boost
            page.keyboard.press("KeyC")
            page.wait_for_timeout(2000)
            page.keyboard.down("KeyW")
            page.keyboard.down("ShiftLeft")
            page.wait_for_timeout(2000)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, "trimmed-racing.png"))
            page.keyboard.up("ShiftLeft")
            page.keyboard.up("KeyW")

            racing_stats = page.evaluate("() => window.__HYDRO_VELOCE_STATS__?.()")
            print(f"Racing renderer.info.render.triangles: {racing_stats['renderTriangles']:,}")

            browser.close()

            if errors:
                print("FAIL: Browser errors detected:", errors, file=sys.stderr)
                return 1

            print("PASS: Ocean mesh trimmed by >50% with zero runtime errors.")
            return 0
    finally:
        server.terminate()
        server.wait()


if __name__ == "__main__":
    sys.exit(main())
