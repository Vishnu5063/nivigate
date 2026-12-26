/**
 * Apple Maps (iOS 18 / 26 Detailed Experience) inspired MapLibre GL style builder.
 * Uses OpenFreeMap keyless OpenMapTiles vector tiles with authentic daylight parchment,
 * cerulean water, sage parks, amber/butter-gold highways, hairline local streets,
 * and translucent 3D building extrusions at street zoom.
 */
(function (global) {
  const OFM_TILE_JSON = "https://tiles.openfreemap.org/planet";
  const OFM_GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

  function buildAppleMapsStyle(mode = "light") {
    const dark = mode === "dark";

    const c = dark ? {
      bg: "#1b1b1e",
      water: "#1f3550",
      waterLine: "#234061",
      park: "#1f3126",
      wood: "#1b2b21",
      residential: "#202024",
      commercial: "#232328",
      hospital: "#2c2023",
      school: "#26231e",
      stadium: "#203428",
      building: "#2c2c32",
      buildingEdge: "#3a3a42",
      aeroway: "#25252b",
      runway: "#34343c",
      boundary: "#565660",
      rail: "#3c3c44",
      minorCasing: "#242429",
      minor: "#34343b",
      tertiary: "#3d3d46",
      secondaryCasing: "#222226",
      secondary: "#474752",
      primaryCasing: "#2b281f",
      primary: "#635535",
      motorwayCasing: "#2b2313",
      motorway: "#826934",
      textPrimary: "#f2f2f7",
      textMuted: "#a1a1aa",
      textWater: "#7ab5ee",
      textPark: "#7dc792",
      halo: "#18181b"
    } : {
      bg: "#f3f0e9",
      water: "#9cccf7",
      waterLine: "#8ec3f4",
      park: "#cde8c5",
      wood: "#c0e2b7",
      residential: "#f0ede6",
      commercial: "#eae5dc",
      hospital: "#fae6e8",
      school: "#f5ebd8",
      stadium: "#c5e5bf",
      building: "#e9e4dc",
      buildingEdge: "#d8d2c8",
      aeroway: "#e4e0d8",
      runway: "#d2cec6",
      boundary: "#aca89f",
      rail: "#c7c3ba",
      minorCasing: "#e1ddd5",
      minor: "#ffffff",
      tertiary: "#ffffff",
      secondaryCasing: "#dcd5c8",
      secondary: "#fefdf9",
      primaryCasing: "#e3c571",
      primary: "#fff0b8",
      motorwayCasing: "#d99d2a",
      motorway: "#fcd968",
      textPrimary: "#1d1d1f",
      textMuted: "#636369",
      textWater: "#2d74b8",
      textPark: "#397a49",
      halo: "#ffffff"
    };

    return {
      version: 8,
      name: dark ? "Apple Maps Night (niviGate)" : "Apple Maps Standard (niviGate)",
      glyphs: OFM_GLYPHS,
      sources: {
        openmaptiles: {
          type: "vector",
          url: OFM_TILE_JSON
        }
      },
      layers: [
        {
          id: "background",
          type: "background",
          paint: { "background-color": c.bg }
        },
        {
          id: "landuse-residential",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "landuse",
          filter: ["in", "class", "residential", "suburb", "neighbourhood"],
          paint: { "fill-color": c.residential, "fill-opacity": 0.9 }
        },
        {
          id: "landuse-commercial",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "landuse",
          filter: ["in", "class", "commercial", "industrial", "retail"],
          paint: { "fill-color": c.commercial, "fill-opacity": 0.85 }
        },
        {
          id: "landuse-hospital",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "landuse",
          filter: ["==", "class", "hospital"],
          paint: { "fill-color": c.hospital }
        },
        {
          id: "landuse-school",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "landuse",
          filter: ["in", "class", "school", "university", "college"],
          paint: { "fill-color": c.school }
        },
        {
          id: "landuse-stadium",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "landuse",
          filter: ["in", "class", "stadium", "pitch", "playground"],
          paint: { "fill-color": c.stadium }
        },
        {
          id: "landcover-wood",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "landcover",
          filter: ["in", "class", "wood", "grass", "farmland", "wetland"],
          paint: {
            "fill-color": [
              "match", ["get", "class"],
              "wood", c.wood,
              "grass", c.park,
              c.park
            ],
            "fill-opacity": [
              "match", ["get", "class"],
              "wood", 0.72,
              "grass", 0.85,
              0.38
            ]
          }
        },
        {
          id: "park",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "park",
          paint: { "fill-color": c.park, "fill-opacity": 0.85 }
        },
        {
          id: "water",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "water",
          paint: { "fill-color": c.water }
        },
        {
          id: "waterway",
          type: "line",
          source: "openmaptiles",
          "source-layer": "waterway",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.waterLine,
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.7, 12, 2.6, 16, 6]
          }
        },
        {
          id: "aeroway-area",
          type: "fill",
          source: "openmaptiles",
          "source-layer": "aeroway",
          filter: ["in", "class", "apron", "aerodrome", "helipad"],
          paint: { "fill-color": c.aeroway }
        },
        {
          id: "aeroway-runway",
          type: "line",
          source: "openmaptiles",
          "source-layer": "aeroway",
          filter: ["in", "class", "runway", "taxiway"],
          paint: {
            "line-color": c.runway,
            "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 14, 12]
          }
        },
        {
          id: "boundary-state",
          type: "line",
          source: "openmaptiles",
          "source-layer": "boundary",
          filter: ["all", ["==", "admin_level", 4], ["!=", "maritime", 1]],
          paint: {
            "line-color": c.boundary,
            "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1.0, 10, 1.8],
            "line-dasharray": [4, 3],
            "line-opacity": 0.75
          }
        },
        {
          id: "boundary-country",
          type: "line",
          source: "openmaptiles",
          "source-layer": "boundary",
          filter: ["all", ["==", "admin_level", 2], ["!=", "maritime", 1]],
          paint: {
            "line-color": c.boundary,
            "line-width": 2.0
          }
        },
        {
          id: "building-3d",
          type: "fill-extrusion",
          source: "openmaptiles",
          "source-layer": "building",
          minzoom: 12.5,
          paint: {
            "fill-extrusion-color": c.building,
            "fill-extrusion-height": [
              "interpolate", ["linear"], ["zoom"],
              12.5, 0,
              13.5, ["coalesce", ["get", "render_height"], 10]
            ],
            "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
            "fill-extrusion-opacity": 0.86
          }
        },
        {
          id: "road-rail",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["==", "class", "rail"],
          minzoom: 10,
          paint: {
            "line-color": c.rail,
            "line-width": 1.1,
            "line-dasharray": [3, 3]
          }
        },
        {
          id: "road-minor-casing",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["in", "class", "minor", "service", "street", "track"],
          minzoom: 12,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.minorCasing,
            "line-width": ["interpolate", ["linear"], ["zoom"], 12, 1.4, 15, 5.5, 18, 12]
          }
        },
        {
          id: "road-minor",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["in", "class", "minor", "service", "street", "track"],
          minzoom: 12,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.minor,
            "line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.8, 15, 4.0, 18, 10]
          }
        },
        {
          id: "road-secondary-casing",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["in", "class", "secondary", "tertiary"],
          minzoom: 8,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.secondaryCasing,
            "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.0, 12, 3.2, 16, 10.5]
          }
        },
        {
          id: "road-secondary",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["in", "class", "secondary", "tertiary"],
          minzoom: 8,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.secondary,
            "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 12, 2.2, 16, 8.2]
          }
        },
        {
          id: "road-primary-casing",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["==", "class", "primary"],
          minzoom: 6,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.primaryCasing,
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.0, 10, 3.2, 15, 10]
          }
        },
        {
          id: "road-primary",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["==", "class", "primary"],
          minzoom: 6,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.primary,
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.6, 10, 2.2, 15, 7.6]
          }
        },
        {
          id: "road-motorway-casing",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["in", "class", "motorway", "trunk"],
          minzoom: 4,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.motorwayCasing,
            "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.0, 8, 3.2, 12, 5.8, 16, 13.5]
          }
        },
        {
          id: "road-motorway",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          filter: ["in", "class", "motorway", "trunk"],
          minzoom: 4,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": c.motorway,
            "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.6, 8, 2.1, 12, 4.2, 16, 10.6]
          }
        },
        {
          id: "water-label",
          type: "symbol",
          source: "openmaptiles",
          "source-layer": "water_name",
          minzoom: 6,
          layout: {
            "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
            "text-font": ["Noto Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 6, 10, 12, 13],
            "text-letter-spacing": 0.12
          },
          paint: {
            "text-color": c.textWater,
            "text-halo-color": c.halo,
            "text-halo-width": 1.2
          }
        },
        {
          id: "road-label",
          type: "symbol",
          source: "openmaptiles",
          "source-layer": "transportation_name",
          minzoom: 12.5,
          layout: {
            "symbol-placement": "line",
            "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
            "text-font": ["Noto Sans Regular"],
            "text-size": 11
          },
          paint: {
            "text-color": c.textMuted,
            "text-halo-color": c.halo,
            "text-halo-width": 1.4
          }
        },
        {
          id: "place-town",
          type: "symbol",
          source: "openmaptiles",
          "source-layer": "place",
          filter: ["in", "class", "town", "suburb", "neighbourhood"],
          minzoom: 7.5,
          layout: {
            "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
            "text-font": ["Noto Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 7.5, 10, 13, 13]
          },
          paint: {
            "text-color": c.textMuted,
            "text-halo-color": c.halo,
            "text-halo-width": 1.5
          }
        },
        {
          id: "place-city",
          type: "symbol",
          source: "openmaptiles",
          "source-layer": "place",
          filter: ["==", "class", "city"],
          minzoom: 4,
          layout: {
            "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
            "text-font": ["Noto Sans Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 5, 12, 9, 15, 13, 18]
          },
          paint: {
            "text-color": c.textPrimary,
            "text-halo-color": c.halo,
            "text-halo-width": 1.8
          }
        },
        {
          id: "aerodrome-label",
          type: "symbol",
          source: "openmaptiles",
          "source-layer": "aerodrome_label",
          minzoom: 10,
          layout: {
            "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
            "text-font": ["Noto Sans Bold"],
            "text-size": 11
          },
          paint: {
            "text-color": dark ? "#b9d5ff" : "#3a5a8c",
            "text-halo-color": c.halo,
            "text-halo-width": 1.5
          }
        },
        {
          id: "state-label",
          type: "symbol",
          source: "openmaptiles",
          "source-layer": "place",
          filter: ["==", "class", "state"],
          maxzoom: 8,
          layout: {
            "text-field": ["upcase", ["coalesce", ["get", "name:en"], ["get", "name"]]],
            "text-font": ["Noto Sans Bold"],
            "text-size": 11,
            "text-letter-spacing": 0.14
          },
          paint: {
            "text-color": c.textMuted,
            "text-halo-color": c.halo,
            "text-halo-width": 1.5
          }
        }
      ]
    };
  }

  global.buildAppleMapsStyle = buildAppleMapsStyle;
})(window);
