import { MODEL } from './protocol.ts'

// Diffusers.js 0.0.1-preview.1 selects sparse tensor ranges for the reviewed
// Bonsai revision. These are the merged [start, end) IDB keys after a full
// text-to-image run, not the sizes of the upstream safetensors files.
// Recheck the ranges and configuration files when changing either pin.
const root = 'https://huggingface.co/' + MODEL.id + '/resolve/' + MODEL.revision + '/'
export const generationConfigs = [
  'text_encoder-mlx-4bit/config.json',
  'transformer-packed-mflux/config.json',
  'transformer-packed-mflux/quantization_config.json',
  'vae/config.json',
  'scheduler/scheduler_config.json',
  'tokenizer/tokenizer_config.json',
  'tokenizer/tokenizer.json',
  'tokenizer/chat_template.jinja',
].map((path) => root + path)

export const generationWeights = [
  {
    url: root + 'text_encoder-mlx-4bit/model.safetensors',
    size: 2_263_022_529,
    dataStart: 102_337,
    ranges: [
      [291130561, 319930817],
      [321241537, 352212929],
      [353523905, 356636865],
      [361879745, 432792257],
      [433570497, 449913537],
      [451224257, 477157313],
      [489609153, 519269569],
      [532499649, 534588609],
      [535899329, 616028353],
      [621271233, 730281921],
      [735524801, 737695937],
      [738801857, 828643009],
      [830035649, 883412161],
      [884722881, 917000129],
      [918106049, 952620481],
      [952948161, 962860737],
      [968103617, 980883393],
      [993335233, 1020210369],
      [1025780929, 1027091649],
      [1039543489, 1058313921],
      [1059624641, 1078426049],
      [1079737025, 1126646721],
      [1139098561, 1193955009],
      [1206406849, 1419357889],
      [1419685569, 1484448705],
      [1496900801, 1618823617],
      [1620134337, 1795445697],
      [1795445953, 1815762369],
      [1821005249, 1821865409],
      [1827108289, 1837077185],
      [1849529025, 1884565697],
      [1897017537, 1905128129],
      [1906438849, 1959287489],
      [1960598209, 2010984385],
      [2016227265, 2128315073],
      [2128320193, 2130209473],
      [2155195073, 2199150273],
      [2199559873, 2232328129],
      [2233106369, 2263022529],
    ],
  },
  {
    url: root + 'transformer-packed-mflux/diffusion_pytorch_model.safetensors',
    size: 1_425_271_472,
    dataStart: 44_720,
    ranges: [[44720, 1425271472]],
  },
  {
    url: root + 'vae/diffusion_pytorch_model.safetensors',
    size: 168_120_878,
    dataStart: 28_128,
    ranges: [
      [28136, 99267054],
      [168110446, 168112558],
    ],
  },
] as const
