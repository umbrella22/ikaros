export type AsyncHookHandler<TArgs> = (args: TArgs) => void | Promise<void>

export type AsyncWaterfallHookHandler<TValue, TContext> = (
  value: TValue,
  context: TContext,
) => TValue | void | Promise<TValue | void>

type HookTap<THandler> = {
  name: string
  handler: THandler
}

export interface AsyncHook<TArgs> {
  tap: (name: string, handler: AsyncHookHandler<TArgs>) => void
  sort: (names: string[]) => void
  call: (args: TArgs) => Promise<void>
  getTapNames: () => string[]
}

export type ObserveWaterfall = (
  plugin: string,
  before: unknown,
) => (after: unknown) => void

export interface AsyncWaterfallHook<TValue, TContext = void> {
  tap: (
    name: string,
    handler: AsyncWaterfallHookHandler<TValue, TContext>,
  ) => void
  sort: (names: string[]) => void
  call: (
    value: TValue,
    context: TContext,
    observe?: ObserveWaterfall,
  ) => Promise<TValue>
  getTapNames: () => string[]
}

export function createAsyncHook<TArgs>(): AsyncHook<TArgs> {
  const taps: HookTap<AsyncHookHandler<TArgs>>[] = []
  const sort = (names: string[]) => sortTaps(taps, names)

  return {
    tap(name, handler) {
      taps.push({ name, handler })
    },

    sort,

    async call(args) {
      for (const tap of taps) {
        await tap.handler(args)
      }
    },

    getTapNames() {
      return taps.map((tap) => tap.name)
    },
  }
}

export function createAsyncWaterfallHook<
  TValue,
  TContext = void,
>(): AsyncWaterfallHook<TValue, TContext> {
  const taps: HookTap<AsyncWaterfallHookHandler<TValue, TContext>>[] = []
  const sort = (names: string[]) => sortTaps(taps, names)

  return {
    tap(name, handler) {
      taps.push({ name, handler })
    },

    sort,

    async call(value, context, observe) {
      let current = value

      for (const tap of taps) {
        const record = observe?.(tap.name, current)
        const next = await tap.handler(current, context)
        if (next !== undefined) {
          current = next
        }
        record?.(current)
      }

      return current
    },

    getTapNames() {
      return taps.map((tap) => tap.name)
    },
  }
}

function sortTaps<THandler>(taps: HookTap<THandler>[], names: string[]): void {
  const rank = new Map(names.map((name, index) => [name, index]))

  taps.sort((left, right) => {
    const leftRank = rank.get(left.name) ?? Number.MAX_SAFE_INTEGER
    const rightRank = rank.get(right.name) ?? Number.MAX_SAFE_INTEGER

    return leftRank - rightRank
  })
}
