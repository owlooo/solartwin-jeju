import React, { useMemo, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Grid, Text } from '@react-three/drei';
import * as THREE from 'three';

interface SolarArray3DProps {
  moduleCount: number;
  tiltDeg: number;
  azimuthDeg: number;
  sunHour: number; // 6 to 18
  siteName: string;
}

// Single solar panel table component
const PanelTable: React.FC<{
  position: [number, number, number];
  tiltRad: number;
  columns?: number;
  rows?: number;
}> = ({ position, tiltRad, columns = 10, rows = 2 }) => {
  const panelWidth = 1.1; // meters
  const panelHeight = 2.2; // meters
  const gap = 0.04;

  const totalWidth = columns * (panelWidth + gap);
  const totalLength = rows * (panelHeight + gap);

  return (
    <group position={position}>
      {/* Structural Mounting Leg Support */}
      <mesh position={[-totalWidth / 2 + 0.5, 0.6, 0]} castShadow>
        <boxGeometry args={[0.08, 1.2, 0.08]} />
        <meshStandardMaterial color="#64748B" metalness={0.8} roughness={0.3} />
      </mesh>
      <mesh position={[totalWidth / 2 - 0.5, 0.6, 0]} castShadow>
        <boxGeometry args={[0.08, 1.2, 0.08]} />
        <meshStandardMaterial color="#64748B" metalness={0.8} roughness={0.3} />
      </mesh>
      <mesh position={[0, 0.6, 0]} castShadow>
        <boxGeometry args={[0.08, 1.2, 0.08]} />
        <meshStandardMaterial color="#64748B" metalness={0.8} roughness={0.3} />
      </mesh>

      {/* Cross Beam */}
      <mesh position={[0, 1.15, 0]} castShadow>
        <boxGeometry args={[totalWidth + 0.4, 0.06, 0.06]} />
        <meshStandardMaterial color="#94A3B8" metalness={0.9} roughness={0.2} />
      </mesh>

      {/* Tilted Solar Table Assembly */}
      <group position={[0, 1.2, 0]} rotation={[tiltRad, 0, 0]}>
        {/* Module Panels Grid */}
        {Array.from({ length: columns }).map((_, cIdx) =>
          Array.from({ length: rows }).map((_, rIdx) => {
            const x = (cIdx - (columns - 1) / 2) * (panelWidth + gap);
            const z = (rIdx - (rows - 1) / 2) * (panelHeight + gap);

            return (
              <group key={`p-${cIdx}-${rIdx}`} position={[x, 0, z]}>
                {/* Aluminum Frame */}
                <mesh castShadow receiveShadow>
                  <boxGeometry args={[panelWidth, 0.04, panelHeight]} />
                  <meshStandardMaterial color="#CBD5E1" metalness={0.85} roughness={0.25} />
                </mesh>

                {/* Photovoltaic Active Cell Surface (Deep Navy/Indigo Glass) */}
                <mesh position={[0, 0.022, 0]} receiveShadow>
                  <boxGeometry args={[panelWidth - 0.04, 0.005, panelHeight - 0.04]} />
                  <meshStandardMaterial
                    color="#0B192C"
                    roughness={0.15}
                    metalness={0.9}
                    emissive="#001830"
                    emissiveIntensity={0.2}
                  />
                </mesh>

                {/* Sub-grid busbars representation */}
                <mesh position={[0, 0.026, 0]}>
                  <boxGeometry args={[panelWidth - 0.08, 0.002, 0.004]} />
                  <meshBasicMaterial color="#94A3B8" />
                </mesh>
              </group>
            );
          })
        )}
      </group>
    </group>
  );
};

// Compass rose on ground
const GroundCompass: React.FC = () => {
  return (
    <group position={[0, 0.01, 0]}>
      {/* Outer Ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[14.8, 15.0, 64]} />
        <meshBasicMaterial color="#94A3B8" transparent opacity={0.4} />
      </mesh>

      {/* North Marker (Red Arrow & Label) */}
      <group position={[0, 0, -15.5]}>
        <Text
          position={[0, 0.1, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          fontSize={1.2}
          color="#DC2626"
          anchorX="center"
          anchorY="middle"
          font="https://fonts.gstatic.com/s/jetbrainsmono/v18/tDbY2o-flEEny0FZhsfKu5WU4zr3E_ad06VQTrWPO290.woff"
        >
          N (0°)
        </Text>
      </group>

      {/* South Marker (Solar Main Direction) */}
      <group position={[0, 0, 15.5]}>
        <Text
          position={[0, 0.1, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          fontSize={1.2}
          color="#D97706"
          anchorX="center"
          anchorY="middle"
          font="https://fonts.gstatic.com/s/jetbrainsmono/v18/tDbY2o-flEEny0FZhsfKu5WU4zr3E_ad06VQTrWPO290.woff"
        >
          S (180° 남향)
        </Text>
      </group>

      {/* East & West Markers */}
      <group position={[15.5, 0, 0]}>
        <Text
          position={[0, 0.1, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          fontSize={1.0}
          color="#64748B"
          anchorX="center"
          anchorY="middle"
        >
          E (90°)
        </Text>
      </group>
      <group position={[-15.5, 0, 0]}>
        <Text
          position={[0, 0.1, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          fontSize={1.0}
          color="#64748B"
          anchorX="center"
          anchorY="middle"
        >
          W (270°)
        </Text>
      </group>
    </group>
  );
};

export const SolarArray3D: React.FC<SolarArray3DProps> = ({
  moduleCount,
  tiltDeg,
  azimuthDeg,
  sunHour,
  siteName,
}) => {
  // Convert tilt to radians
  const tiltRad = (tiltDeg * Math.PI) / 180;

  // Azimuth rotation: In navigation, 180 = South (+Z).
  // When azimuth = 180, rotationY = 0.
  const azimuthRad = ((180 - azimuthDeg) * Math.PI) / 180;

  // Compute table layout based on moduleCount
  // We arrange modules into tables of 2 rows x (cols)
  // e.g., 160 modules = 4 tables of 20 cols x 2 rows (40 panels each)
  const tablesLayout = useMemo(() => {
    const modulesPerTable = 40;
    const numTables = Math.max(1, Math.ceil(moduleCount / modulesPerTable));
    const tables: Array<{ pos: [number, number, number]; cols: number; rows: number }> = [];

    const spacingZ = 5.2; // Pitch between rows to avoid self-shading
    const startZ = -((numTables - 1) * spacingZ) / 2;

    for (let i = 0; i < numTables; i++) {
      const remainingModules = moduleCount - i * modulesPerTable;
      const countThisTable = Math.min(modulesPerTable, Math.max(2, remainingModules));
      const cols = Math.ceil(countThisTable / 2);
      tables.push({
        pos: [0, 0, startZ + i * spacingZ],
        cols: cols,
        rows: 2,
      });
    }
    return tables;
  }, [moduleCount]);

  // Sun Light trajectory simulation (6h to 18h)
  const sunPosition = useMemo(() => {
    const fraction = (sunHour - 6) / 12; // 0 to 1
    const sunAngle = fraction * Math.PI; // 0 to PI
    // East -> South -> West
    const x = -Math.cos(sunAngle) * 35;
    const y = Math.sin(sunAngle) * 28 + 2;
    const z = Math.cos(sunAngle) * 10 + 20; // South inclination
    return [x, y, z] as [number, number, number];
  }, [sunHour]);

  return (
    <div className="relative w-full h-full bg-slate-900 rounded-lg overflow-hidden border border-slate-800 shadow-inner">
      {/* 3D Canvas */}
      <Canvas
        shadows
        camera={{ position: [18, 14, 20], fov: 45 }}
        className="w-full h-full"
      >
        <color attach="background" args={['#0B0F19']} />
        
        {/* Ambient & Directional Lighting */}
        <ambientLight intensity={0.4} />
        <directionalLight
          position={sunPosition}
          intensity={1.8}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-far={80}
          shadow-camera-left={-25}
          shadow-camera-right={25}
          shadow-camera-top={25}
          shadow-camera-bottom={-25}
          color="#FFF8E7"
        />

        {/* Visual Sun Marker */}
        <mesh position={sunPosition}>
          <sphereGeometry args={[1.2, 16, 16]} />
          <meshBasicMaterial color="#F59E0B" />
        </mesh>

        {/* Orbit Controls */}
        <OrbitControls
          enableDamping
          dampingFactor={0.05}
          maxPolarAngle={Math.PI / 2 - 0.05} // Do not go below ground
          minDistance={5}
          maxDistance={50}
        />

        {/* Ground Grid */}
        <Grid
          position={[0, 0, 0]}
          args={[34, 34]}
          cellSize={1}
          cellThickness={0.8}
          cellColor="#1E293B"
          sectionSize={5}
          sectionThickness={1.2}
          sectionColor="#334155"
          fadeDistance={30}
          fadeStrength={1}
        />

        {/* Ground Plane (Grass/Earth Tint) */}
        <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[60, 60]} />
          <meshStandardMaterial color="#0F172A" roughness={0.9} />
        </mesh>

        {/* Ground Compass */}
        <GroundCompass />

        {/* Entire Solar Array Rotated by Azimuth */}
        <group rotation={[0, azimuthRad, 0]}>
          {tablesLayout.map((table, idx) => (
            <PanelTable
              key={`tbl-${idx}`}
              position={table.pos}
              tiltRad={tiltRad}
              columns={table.cols}
              rows={table.rows}
            />
          ))}
        </group>
      </Canvas>

      {/* Engineering Overlay Badges */}
      <div className="absolute top-3 left-3 bg-slate-950/85 backdrop-blur border border-slate-800 rounded px-3 py-2 text-xs font-mono text-slate-200 pointer-events-none shadow-md">
        <div className="flex items-center space-x-2 text-solar-500 font-bold mb-1">
          <span className="w-2 h-2 rounded-full bg-solar-500 animate-pulse"></span>
          <span>3D DIGITAL TWIN · {siteName}</span>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] text-slate-400">
          <div>모듈 수량: <span className="text-white font-semibold">{moduleCount}장</span></div>
          <div>DC 용량: <span className="text-white font-semibold">{(moduleCount * 0.625).toFixed(1)} kW</span></div>
          <div>경사각: <span className="text-solar-400 font-semibold">{tiltDeg.toFixed(1)}°</span></div>
          <div>방위각: <span className="text-solar-400 font-semibold">{azimuthDeg.toFixed(1)}° {azimuthDeg === 180 ? '(정남)' : ''}</span></div>
          <div>태양 시각: <span className="text-white font-semibold">{Math.floor(sunHour).toString().padStart(2, '0')}:{(Math.round((sunHour % 1) * 60)).toString().padStart(2, '0')}</span></div>
          <div>좌표계: <span className="text-emerald-400 font-semibold">KST 기준</span></div>
        </div>
      </div>

      <div className="absolute bottom-3 right-3 bg-slate-950/85 backdrop-blur border border-slate-800 rounded px-2.5 py-1 text-[11px] font-mono text-slate-400 pointer-events-none">
        마우스 좌클릭: 3D 회전 | 우클릭: 패닝 | 휠: 줌
      </div>
    </div>
  );
};
