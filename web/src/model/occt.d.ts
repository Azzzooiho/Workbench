declare module 'occt-import-js' {
  interface Result {
    success: boolean
    meshes: { name: string; attributes: { position: { array: number[] } }; index: { array: number[] } }[]
  }
  export default function occt(o: { locateFile: () => string }): Promise<{
    ReadStepFile(b: Uint8Array, o: Record<string, unknown>): Result
  }>
}
