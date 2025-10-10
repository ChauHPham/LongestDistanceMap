import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet-routing-machine';
import 'leaflet-routing-machine/dist/leaflet-routing-machine.css';

interface RoutingMachineProps {
  waypoints: Array<{ lat: number; lng: number; name?: string }>;
  mode?: "shortest" | "longest";
}

const RoutingMachine: React.FC<RoutingMachineProps> = ({ waypoints, mode = "shortest" }) => {
  const map = useMap();

  useEffect(() => {
    if (!map || waypoints.length < 2) return;

    console.log("RoutingMachine: Creating routing control with waypoints:", waypoints, "mode:", mode);

    let routingControl;

    if (mode === "longest") {
      // For longest route, create intermediate waypoints to make it more scenic/roundabout
      const start = waypoints[0];
      const end = waypoints[waypoints.length - 1];
      
      // Calculate midpoint and add some offset to create a detour
      const midLat = (start.lat + end.lat) / 2;
      const midLng = (start.lng + end.lng) / 2;
      
      // Create a detour point that's offset from the direct path
      const detourOffset = 0.1; // Adjust this to make the detour more/less dramatic
      const detourLat = midLat + detourOffset;
      const detourLng = midLng + detourOffset;
      
      // Create waypoints with detour
      const scenicWaypoints = [start, { lat: detourLat, lng: detourLng }, end];
      
      routingControl = L.Routing.control({
        waypoints: scenicWaypoints.map(({ lat, lng }) => L.latLng(lat, lng)),
        draggableWaypoints: false,
        addWaypoints: false,
        routeWhileDragging: false,
        show: false,
        createMarker: () => null,
        lineOptions: {
          styles: [{
            color: '#ff6b35', // Orange for longest
            weight: 4,
            opacity: 0.8
          }]
        }
      }).addTo(map);
    } else {
      // Standard shortest route
      routingControl = L.Routing.control({
        waypoints: waypoints.map(({ lat, lng }) => L.latLng(lat, lng)),
        draggableWaypoints: false,
        addWaypoints: false,
        routeWhileDragging: false,
        show: false,
        createMarker: () => null,
        lineOptions: {
          styles: [{
            color: '#1a73e8', // Blue for shortest
            weight: 4,
            opacity: 0.8
          }]
        }
      }).addTo(map);
    }

    console.log("RoutingMachine: Added routing control to map");

    return () => {
      console.log("RoutingMachine: Removing routing control from map");
      try {
        if (map && routingControl) {
          map.removeControl(routingControl);
        }
      } catch (error) {
        console.warn("RoutingMachine: Error removing control, likely already removed", error);
      }
    };
  }, [map, waypoints, mode]);

  return null;
};

export default RoutingMachine;
