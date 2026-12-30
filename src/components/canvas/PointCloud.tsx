'use client'

import { useMemo, useRef, useEffect } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { detailGeometry, type DetailScan } from '@/lib/detail-scan'
import { useStore } from '@/store'

import './MemoryShaderMaterial'

interface PointCloudProps {
    scan: DetailScan
    onReady?: () => void
    traceIndices?: number[]
    position?: [number, number, number]
    scale?: number
    opacity?: number
    disableClientSampling?: boolean
    onClick?: () => void
}

export function PointCloud({
    scan,
    onReady,
    traceIndices,
    position = [0, 0, 0],
    scale = 1,
    opacity = 1,
    disableClientSampling = false,
    onClick
}: PointCloudProps) {
    const materialRef = useRef<THREE.ShaderMaterial>(null)

    // Read sampling and point size from store
    const samplePercent = useStore((s) => s.samplePercent)
    const effectiveSamplePercent = disableClientSampling ? 100 : samplePercent
    const pointSize = useStore((s) => s.pointSize)

    const draw = useRef<'pending' | 'drawn' | 'ready'>('pending')
    const processedGeometry = useMemo(() => {
        const geometry = detailGeometry(scan, effectiveSamplePercent)
        if (!traceIndices?.length) return geometry
        const mask = new Float32Array(geometry.getAttribute('position').count)
        for (const index of traceIndices) {
            if (index < mask.length) mask[index] = 1
        }
        geometry.setAttribute('aTraceMask', new THREE.BufferAttribute(mask, 1))
        return geometry
    }, [scan, traceIndices, effectiveSamplePercent])

    useEffect(() => {
        useStore.getState().set({
            totalPoints: scan.positions.length / 3,
            renderedPoints: processedGeometry.getAttribute('position').count,
        })
        return () => processedGeometry.dispose()
    }, [processedGeometry, scan])

    // Update uniforms every frame
    useFrame((state) => {
        // Signal on the frame after the first real draw, including shader
        // compilation and the post-processing pass, never on network arrival.
        if (draw.current === 'drawn') {
            draw.current = 'ready'
            onReady?.()
        }
        if (materialRef.current) {
            materialRef.current.uniforms.uTime.value = state.clock.getElapsedTime()
            materialRef.current.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
            materialRef.current.uniforms.uSize.value = pointSize
        }
    })

    return (
        <group position={position}>
            <points
                geometry={processedGeometry}
                onAfterRender={() => { if (draw.current === 'pending') draw.current = 'drawn' }}
                scale={scale}
                onClick={onClick}
                onPointerOver={onClick ? () => { document.body.style.cursor = 'pointer' } : undefined}
                onPointerOut={onClick ? () => { document.body.style.cursor = 'auto' } : undefined}
            >
                {/* @ts-expect-error Custom shader material is registered at runtime. */}
                <memoryShaderMaterial
                    ref={materialRef}
                    transparent
                    depthWrite={false}
                    vertexColors
                    opacity={opacity}
                    blending={THREE.NormalBlending}
                />
            </points>
        </group>
    )
}
