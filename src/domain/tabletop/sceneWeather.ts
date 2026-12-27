export const SCENE_WEATHER = [
  { value: 'none', label: 'Без эффекта' },
  { value: 'rain', label: 'Дождь' },
  { value: 'snow', label: 'Снег' },
  { value: 'sparks', label: 'Светлячки' },
  { value: 'fog', label: 'Туман' },
  { value: 'ash', label: 'Пепел и искры' }
] as const;

export type SceneWeather = typeof SCENE_WEATHER[number]['value'];

export function sceneWeather(value: unknown): SceneWeather {
  return SCENE_WEATHER.find(option => option.value === value)?.value ?? 'none';
}
