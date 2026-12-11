import { CoordinatesDto } from "../interfaces/coordonate.dto";

const EARTH_RADIUS = Number(process.env.EARTH_RADIUS_M) || 6_371_000;

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function distanceInMeters(
    a: CoordinatesDto,
    b: CoordinatesDto,
){

    const diffLat = toRad(b.latitude) - toRad(a.latitude);
    const diffLong = toRad(b.longitude) - toRad(a.longitude);
    
    const demi_corde = Math.sin(diffLat/2)**2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(diffLong/2)**2;
    const distance = 2 * EARTH_RADIUS * Math.asin(Math.sqrt(demi_corde));
    return distance;
}
