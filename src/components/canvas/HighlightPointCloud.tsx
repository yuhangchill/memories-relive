'use client'

import { useMemo, useRef, useEffect } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { detailGeometry, type DetailScan } from '@/lib/detail-scan'
import { useStore } from '@/store'

import './HighlightShaderMaterial'

interface HighlightPointCloudProps {
    scan: DetailScan
    position?: [number, number, number]
    scale?: number
}

export function HighlightPointCloud({
    scan,
    position = [0, 0, 0],
    scale = 1,
}: HighlightPointCloudProps) {
    const materialRef = useRef<THREE.ShaderMaterial>(null)

    const hlFullSample = useStore((s) => s.hlFullSample)
    const samplePercent = useStore((s) => s.samplePercent)
    const pointSize = useStore((s) => s.pointSize)
    const hlGlowIntensity = useStore((s) => s.hlGlowIntensity)

    const effectiveSample = hlFullSample ? 100 : samplePercent

    const processedGeometry = useMemo(() => detailGeometry(scan, effectiveSample), [scan, effectiveSample])
    useEffect(() => () => processedGeometry.dispose(), [processedGeometry])

    // Update uniforms every frame
    useFrame((state) => {
        if (materialRef.current) {
            materialRef.current.uniforms.uTime.value = state.clock.getElapsedTime()
            materialRef.current.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
            materialRef.current.uniforms.uSize.value = pointSize
            materialRef.current.uniforms.uBrightness.value = hlGlowIntensity
        }
    })

    return (
        <group position={position}>
            <points
                geometry={processedGeometry}
                scale={scale}
                renderOrder={1}
            >
                {/* @ts-expect-error Custom shader material is registered at runtime. */}
                <highlightShaderMaterial
                    ref={materialRef}
                    transparent
                    depthWrite={false}
                    depthTest
                    vertexColors
                    blending={THREE.NormalBlending}
                />
            </points>
        </group>
    )
}
