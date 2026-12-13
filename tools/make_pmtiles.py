#!/usr/bin/env python3
"""GeoJSON -> PMTiles (MVT) 変換。tippecanoe代替の最小実装。
使い方: make_pmtiles.py in.geojson out.pmtiles layer_name maxzoom
"""
import json, sys, gzip
import mercantile
from shapely.geometry import shape, mapping, box
from shapely.ops import transform
import mapbox_vector_tile
from pmtiles.writer import Writer
from pmtiles.tile import TileType, Compression, zxy_to_tileid

EXTENT = 4096
BUFFER = 64  # extent単位

def lonlat_to_tile_xy(lon, lat, tile):
    # タイル内座標(extent)へ
    import math
    n = 2 ** tile.z
    x = (lon + 180.0) / 360.0 * n
    lat_r = math.radians(max(min(lat, 85.05112878), -85.05112878))
    y = (1.0 - math.log(math.tan(lat_r) + 1.0 / math.cos(lat_r)) / math.pi) / 2.0 * n
    return ((x - tile.x) * EXTENT, (y - tile.y) * EXTENT)

def main():
    src, dst, layer, maxzoom = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
    data = json.load(open(src, encoding="utf-8"))
    feats = data["features"] if data.get("type") == "FeatureCollection" else [
        {"type": "Feature", "geometry": g, "properties": {}} for g in data.get("geometries", [])]
    geoms = []
    for f in feats:
        if not f.get("geometry"):
            continue
        g = shape(f["geometry"])
        if not g.is_valid:
            g = g.buffer(0)
        geoms.append((g, f.get("properties") or {}))
    print(f"features={len(geoms)}")
    with open(dst, "wb") as fh:
        writer = Writer(fh)
        total = 0
        for z in range(0, maxzoom + 1):
            # 簡略化許容誤差: ズームが低いほど粗く
            tol = 360.0 / (2 ** z) / EXTENT * 1.0
            tiles = {}
            for g, props in geoms:
                gs = g.simplify(tol, preserve_topology=True) if tol > 0 else g
                if gs.is_empty:
                    continue
                minx, miny, maxx, maxy = gs.bounds
                for tile in mercantile.tiles(minx, miny, maxx, maxy, [z]):
                    tiles.setdefault(tile, []).append((gs, props))
            for tile, items in tiles.items():
                bounds = mercantile.bounds(tile)
                # バッファ分広げた矩形でクリップ
                dx = (bounds.east - bounds.west) * BUFFER / EXTENT
                dy = (bounds.north - bounds.south) * BUFFER / EXTENT
                clip = box(bounds.west - dx, bounds.south - dy, bounds.east + dx, bounds.north + dy)
                out_feats = []
                for gs, props in items:
                    inter = gs.intersection(clip)
                    if inter.is_empty:
                        continue
                    # タイル座標系へ変換(y反転はMVTエンコーダ側のquantizeに任せず自前で)
                    def conv(xs, ys, zs=None, tile=tile):
                        pts = [lonlat_to_tile_xy(x, y, tile) for x, y in zip(xs, ys)]
                        return ([p[0] for p in pts], [p[1] for p in pts])
                    tg = transform(conv, inter)
                    out_feats.append({"geometry": mapping(tg), "properties": props})
                if not out_feats:
                    continue
                encoded = mapbox_vector_tile.encode(
                    [{"name": layer, "features": out_feats}],
                    default_options={"extents": EXTENT, "quantize_bounds": (-BUFFER, -BUFFER, EXTENT + BUFFER, EXTENT + BUFFER), "y_coord_down": True})
                writer.write_tile(zxy_to_tileid(tile.z, tile.x, tile.y), gzip.compress(encoded))
                total += 1
            print(f"z={z} tiles cumulative={total}")
        writer.finalize({"tile_type": TileType.MVT, "tile_compression": Compression.GZIP,
                         "min_zoom": 0, "max_zoom": maxzoom,
                         "min_lon_e7": int(118 * 1e7), "min_lat_e7": int(18 * 1e7),
                         "max_lon_e7": int(158 * 1e7), "max_lat_e7": int(48 * 1e7),
                         "center_zoom": 5, "center_lon_e7": int(138 * 1e7), "center_lat_e7": int(38 * 1e7)},
                        {"name": layer})
    print("done", dst)

if __name__ == "__main__":
    main()
