import * as React from "react"
import { PHONE_MAX, PHONE_MEDIA_QUERY } from "@/lib/breakpoints"

/** True on a phone-width viewport (PHONE_MAX, 799px; an iPad in portrait is a tablet). */
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const mql = window.matchMedia(PHONE_MEDIA_QUERY)
    const onChange = () => {
      setIsMobile(window.innerWidth <= PHONE_MAX)
    }
    mql.addEventListener("change", onChange)
    setIsMobile(window.innerWidth <= PHONE_MAX)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return !!isMobile
}
