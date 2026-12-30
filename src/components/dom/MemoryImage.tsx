'use client'

import { useState, type ComponentPropsWithoutRef } from 'react'
import { memoryImageSources, type ImageVariant } from '@/lib/memoryImages'

type Props = Omit<ComponentPropsWithoutRef<'img'>, 'src' | 'srcSet' | 'alt'> & {
    src: string | null | undefined
    cloud?: string | null
    alt: string
    variant: ImageVariant
}

const placeholder = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240">' +
    '<path fill="#151515" d="M0 0h320v240H0z"/>' +
    '<g stroke="#686868" stroke-width="1.5" fill="none"><rect x="146" y="109" width="28" height="22" rx="4"/>' +
    '<circle cx="154" cy="116" r="2"/><path d="m147 128 7-6 5 4 7-8 8 8"/></g></svg>'
)

export function MemoryImage(props: Props) {
    // A reused map popup must start with the preferred source for each photo.
    return <Photo key={`${props.variant}:${props.src}:${props.cloud}`} {...props} />
}

function Photo({ src, cloud, variant, alt, onError, ...props }: Props) {
    const [index, setIndex] = useState(0)
    const sources = memoryImageSources(src, variant, cloud)
    return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
            decoding="async"
            loading={variant === 'grid' ? 'lazy' : 'eager'}
            {...props}
            src={sources[index] ?? placeholder}
            data-point-cloud={variant === 'grid' && cloud && sources[index] === cloud ? '' : undefined}
            alt={alt}
            onError={event => {
                if (index < sources.length) setIndex(index + 1)
                onError?.(event)
            }}
        />
    )
}
