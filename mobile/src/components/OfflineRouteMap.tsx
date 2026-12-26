import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { Colors, Radii } from "../theme/colors";
import type { RouteGeo } from "../services/types";

interface Props {
  route?: RouteGeo | null;
  title: string;
  offline?: boolean;
  height?: number;
}

/**
 * Zero-network vector corridor map renderer using react-native-svg.
 * Renders smoothly in Expo Go, Android, iOS, and 100% offline dead zones (Inavolu / Thullur).
 * For production native vector tiles in EAS dev clients, pair with @maplibre/maplibre-react-native.
 */
export function OfflineRouteMap({ route, title, offline, height = 165 }: Props) {
  const pts = route?.geometry || [];
  const width = 340;
  const pad = 22;

  let pathD = "";
  let start = { x: pad, y: height / 2 };
  let end = { x: width - pad, y: height / 2 };

  if (pts.length >= 2) {
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    const minX = Math.min(...lons);
    const maxX = Math.max(...lons);
    const minY = Math.min(...lats);
    const maxY = Math.max(...lats);
    const sx = (x: number) => pad + ((x - minX) / (maxX - minX || 1)) * (width - pad * 2);
    const sy = (y: number) => height - pad - ((y - minY) / (maxY - minY || 1)) * (height - pad * 2);
    pathD = pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`)
      .join(" ");
    start = { x: sx(pts[0][0]), y: sy(pts[0][1]) };
    end = { x: sx(pts[pts.length - 1][0]), y: sy(pts[pts.length - 1][1]) };
  }

  return (
    <View style={[styles.wrap, { height }]}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        <Rect x="0" y="0" width={width} height={height} rx={12} fill="#EAF2F2" />
        <Path d={`M0 ${height * 0.35} H${width} M0 ${height * 0.7} H${width} M${width * 0.33} 0 V${height} M${width * 0.66} 0 V${height}`} stroke="#D8E5E5" strokeWidth="1" />
        {pathD ? (
          <>
            <Path d={pathD} fill="none" stroke="#FFFFFF" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
            <Path d={pathD} fill="none" stroke={Colors.brand} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
            <Circle cx={start.x} cy={start.y} r="7" fill={Colors.brandDark} stroke="#FFFFFF" strokeWidth="2.5" />
            <Circle cx={end.x} cy={end.y} r="7" fill={Colors.slate} stroke="#FFFFFF" strokeWidth="2.5" />
          </>
        ) : null}
      </Svg>
      <View style={styles.pill}>
        <Text style={styles.pillText}>
          {offline ? "OFFLINE · " : ""}
          {title}
          {route?.distance_km ? ` · ${route.distance_km} km` : ""}
          {route?.duration_min ? ` · ${route.duration_min} min` : ""}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: Radii.md,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: Colors.border,
    position: "relative",
    backgroundColor: "#EAF2F2",
  },
  pill: {
    position: "absolute",
    top: 8,
    left: 8,
    backgroundColor: "rgba(255,255,255,0.95)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  pillText: {
    fontSize: 11,
    fontWeight: "700",
    color: Colors.slate,
  },
});
