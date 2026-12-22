import { toEarthVector, type Vec3 } from './earthRenderer';

export interface MajorMetro {
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  /** 1 = global megacity / primary hub, 2 = major regional metro */
  readonly tier: 1 | 2;
  readonly vec: Vec3;
}

type RawMetro = readonly [name: string, lat: number, lon: number, tier: 1 | 2];

/**
 * ~116 curated major global metropolitan centers balanced across every inhabited continent.
 * Rendered as subtle warm-yellow pinpoints on the shared 2D overlay with screen-space decluttering.
 */
const RAW_METROS: readonly RawMetro[] = [
  // North America
  ['New York', 40.71, -74.01, 1],
  ['Los Angeles', 34.05, -118.24, 1],
  ['Chicago', 41.88, -87.63, 1],
  ['Toronto', 43.65, -79.38, 1],
  ['Mexico City', 19.43, -99.13, 1],
  ['San Francisco', 37.77, -122.42, 1],
  ['Washington DC', 38.91, -77.04, 1],
  ['Miami', 25.76, -80.19, 1],
  ['Houston', 29.76, -95.37, 2],
  ['Dallas', 32.78, -96.8, 2],
  ['Boston', 42.36, -71.06, 2],
  ['Seattle', 47.61, -122.33, 2],
  ['Atlanta', 33.75, -84.39, 2],
  ['Denver', 39.74, -104.99, 2],
  ['Phoenix', 33.45, -112.07, 2],
  ['Montreal', 45.5, -73.57, 2],
  ['Vancouver', 49.28, -123.12, 2],
  ['Philadelphia', 39.95, -75.17, 2],
  ['Detroit', 42.33, -83.05, 2],
  ['Minneapolis', 44.98, -93.27, 2],
  ['Guadalajara', 20.66, -103.35, 2],
  ['Monterrey', 25.69, -100.32, 2],
  ['Havana', 23.11, -82.37, 2],
  ['Panama City', 8.98, -79.52, 2],
  ['Honolulu', 21.31, -157.86, 2],
  ['Anchorage', 61.22, -149.9, 2],

  // South America
  ['Sao Paulo', -23.55, -46.63, 1],
  ['Buenos Aires', -34.6, -58.38, 1],
  ['Rio de Janeiro', -22.91, -43.17, 1],
  ['Bogota', 4.71, -74.07, 1],
  ['Lima', -12.05, -77.04, 1],
  ['Santiago', -33.45, -70.67, 1],
  ['Caracas', 10.48, -66.9, 2],
  ['Medellin', 6.24, -75.58, 2],
  ['Quito', -0.18, -78.47, 2],
  ['Brasilia', -15.79, -47.88, 2],
  ['Salvador', -12.97, -38.5, 2],
  ['Montevideo', -34.9, -56.16, 2],

  // Europe
  ['London', 51.51, -0.13, 1],
  ['Paris', 48.86, 2.35, 1],
  ['Berlin', 52.52, 13.4, 1],
  ['Madrid', 40.42, -3.7, 1],
  ['Rome', 41.9, 12.5, 1],
  ['Moscow', 55.76, 37.62, 1],
  ['Istanbul', 41.01, 28.98, 1],
  ['Amsterdam', 52.37, 4.9, 2],
  ['Barcelona', 41.39, 2.17, 2],
  ['Milan', 45.46, 9.19, 2],
  ['Munich', 48.14, 11.58, 2],
  ['Frankfurt', 50.11, 8.68, 2],
  ['Vienna', 48.21, 16.37, 2],
  ['Zurich', 47.37, 8.54, 2],
  ['Brussels', 50.85, 4.35, 2],
  ['Warsaw', 52.23, 21.01, 2],
  ['Stockholm', 59.33, 18.07, 2],
  ['Oslo', 59.91, 10.75, 2],
  ['Copenhagen', 55.68, 12.57, 2],
  ['Helsinki', 60.17, 24.94, 2],
  ['Dublin', 53.35, -6.26, 2],
  ['Lisbon', 38.72, -9.14, 2],
  ['Athens', 37.98, 23.73, 2],
  ['Prague', 50.08, 14.44, 2],
  ['Budapest', 47.5, 19.04, 2],
  ['Kyiv', 50.45, 30.52, 2],
  ['Saint Petersburg', 59.93, 30.34, 2],
  ['Reykjavik', 64.15, -21.94, 2],

  // Africa & Middle East
  ['Cairo', 30.04, 31.24, 1],
  ['Lagos', 6.52, 3.38, 1],
  ['Johannesburg', -26.2, 28.05, 1],
  ['Nairobi', -1.29, 36.82, 1],
  ['Kinshasa', -4.32, 15.31, 1],
  ['Dubai', 25.2, 55.27, 1],
  ['Riyadh', 24.71, 46.68, 1],
  ['Tehran', 35.69, 51.39, 1],
  ['Casablanca', 33.57, -7.59, 2],
  ['Algiers', 36.75, 3.06, 2],
  ['Accra', 5.6, -0.19, 2],
  ['Addis Ababa', 9.03, 38.74, 2],
  ['Dar es Salaam', -6.79, 39.21, 2],
  ['Cape Town', -33.92, 18.42, 2],
  ['Luanda', -8.84, 13.23, 2],
  ['Dakar', 14.72, -17.47, 2],
  ['Tel Aviv', 32.09, 34.78, 2],
  ['Doha', 25.29, 51.53, 2],
  ['Baghdad', 33.31, 44.37, 2],
  ['Ankara', 39.93, 32.86, 2],

  // South, East & Southeast Asia
  ['Tokyo', 35.68, 139.69, 1],
  ['Seoul', 37.57, 126.98, 1],
  ['Shanghai', 31.23, 121.47, 1],
  ['Beijing', 39.9, 116.41, 1],
  ['Hong Kong', 22.32, 114.17, 1],
  ['Singapore', 1.35, 103.82, 1],
  ['Mumbai', 19.08, 72.88, 1],
  ['Delhi', 28.61, 77.21, 1],
  ['Bangkok', 13.76, 100.5, 1],
  ['Jakarta', -6.21, 106.85, 1],
  ['Manila', 14.6, 120.98, 1],
  ['Karachi', 24.86, 67.01, 1],
  ['Dhaka', 23.81, 90.41, 1],
  ['Bengaluru', 12.97, 77.59, 1],
  ['Osaka', 34.69, 135.5, 2],
  ['Taipei', 25.03, 121.57, 2],
  ['Shenzhen', 22.54, 114.06, 2],
  ['Guangzhou', 23.13, 113.26, 2],
  ['Chengdu', 30.57, 104.07, 2],
  ['Chongqing', 29.56, 106.55, 2],
  ['Ho Chi Minh City', 10.82, 106.63, 2],
  ['Hanoi', 21.03, 105.85, 2],
  ['Kuala Lumpur', 3.14, 101.69, 2],
  ['Kolkata', 22.57, 88.36, 2],
  ['Chennai', 13.08, 80.27, 2],
  ['Hyderabad', 17.39, 78.49, 2],
  ['Lahore', 31.55, 74.36, 2],
  ['Almaty', 43.24, 76.89, 2],
  ['Tashkent', 41.3, 69.24, 2],
  ['Novosibirsk', 55.01, 82.93, 2],

  // Oceania
  ['Sydney', -33.87, 151.21, 1],
  ['Melbourne', -37.81, 144.96, 1],
  ['Auckland', -36.85, 174.76, 1],
  ['Brisbane', -27.47, 153.03, 2],
  ['Perth', -31.95, 115.86, 2],
];

export const MAJOR_METROS: readonly MajorMetro[] = RAW_METROS.map(([name, lat, lon, tier]) => ({
  name,
  lat,
  lon,
  tier,
  vec: toEarthVector(lat, lon),
}));
