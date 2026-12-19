/** The in-browser part of the AI Video Studio. Loaded on demand (it pulls in Mediabunny). */
export { speechGain } from './dsp'
export { loadFonts, loadImage } from './graphics'
export { renderVideo, type RenderedVideo } from './renderer'
export { StudioError, extractFrames, extractSpeech, openSource, type SourceMedia } from './source'
export { renderArticleImage, renderThumbnail } from './stills'
