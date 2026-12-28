const transportTimeout = 8000

export async function boundedTransport<T>(call: Promise<T>, label: string, lateSettled?: () => void,
                                          limit = transportTimeout): Promise<T> {
  let timer: number | undefined
  let timedOut = false
  const timeoutError = Error(label + ' timed out')
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      timedOut = true
      reject(timeoutError)
    }, limit)
  })
  call.then(
    () => { if (timedOut) lateSettled?.() },
    () => { if (timedOut) lateSettled?.() }
  )
  try {
    return await Promise.race([call, timeout])
  } catch (error) {
    if (error === timeoutError) timedOut = true
    throw error
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
  }
}

// Even warns that a storage call overlapping a page or image send can drop the G2 connection.
let last: Promise<unknown> = Promise.resolve()
export function oneAtATime<T>(run: () => Promise<T>, patience?: number): Promise<T> {
  const turn = patience === undefined ? last : Promise.race([last, new Promise(resolve => setTimeout(resolve, patience))])
  const result = turn.then(run)
  last = Promise.allSettled([last, result])
  return result
}
