import { useRoute, useRouter } from 'vue-router'
export function useProfile() {
  const router = useRouter(),
    route = useRoute()
  function openProfile(uid: number) {
    return router.push({
      path: route.path,
      query: { ...route.query, profile: String(uid) },
      hash: route.hash,
      state: { profileOrigin: route.fullPath },
    })
  }
  function closeProfile() {
    const { profile, ...query } = route.query
    const target = { path: route.path, query, hash: route.hash }
    if (history.state?.profileOrigin === router.resolve(target).fullPath) router.back()
    else void router.replace(target)
  }
  return { openProfile, closeProfile }
}
