import { useEffect, useState } from 'react'
import MarkerDiscovery, { MarkerUsage } from '../components/MarkerDiscovery'
import MarkerLibrary from '../components/MarkerLibrary'
import { markersApi } from '../utils/api'
import { setMarkers } from '../utils/customKinds'
import { useViewAsReason } from '../utils/viewAs'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'

export default function MarkersPage({ userId }) {
  const reason = useViewAsReason()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    markersApi.list().then(result => {
      if (!current) return
      setData(result)
      setError(null)
    }, err => {
      if (current) setError(err.message)
    })
    return () => { current = false }
  }, [attempt])

  const markers = data?.markers ?? []
  const limit = data?.limit ?? 20
  const full = markers.filter(one => !one.slot).length >= limit ? `You have ${limit} custom markers. Remove one to add another.` : undefined
  useEffect(() => {
    setMarkers(data?.markers ?? [])
    return () => setMarkers([])
  }, [data])

  const show = update => {
    setData(current => ({ ...current, markers: update(current.markers) }))
    setError(null)
  }
  const onSave = marker => show(list => list.some(one => one.id === marker.id)
    ? list.map(one => one.id === marker.id ? marker : one)
    : [...list, marker])
  const onRemove = async marker => {
    try {
      await markersApi.remove(marker.id)
      show(list => list.filter(one => one.id !== marker.id))
      return true
    } catch (err) {
      setError(err.message)
      return false
    }
  }
  const catalog = { markers, limit, full, onSave, onRemove, reason }
  return (
    <Page width="narrow">
      <PageHeader title="Markers" back={{ to: '/', label: 'Back to drafts' }} />
      <Stack gap={8}>
        {error && (
          <Banner tone="danger" role="alert" actions={<Button onClick={() => setAttempt(n => n + 1)}>Reload markers</Button>}>{error}</Banner>
        )}
        {!data && !error && <Skeleton lines={5} />}
        {data && (
          <>
            <MarkerLibrary catalog={catalog} />
            <MarkerDiscovery userId={userId} catalog={catalog} />
            <MarkerUsage usage={data.kinds_used} markers={markers} />
          </>
        )}
      </Stack>
    </Page>
  )
}
