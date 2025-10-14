# Parody Maps — Longest vs Shortest Paths

A React application that compares shortest vs longest paths on road networks using OpenStreetMap data. Perfect for finding the most scenic routes or avoiding highways!

<img width="3824" height="1960" alt="parodymaps" src="https://github.com/user-attachments/assets/e12948a8-25e0-4a1d-94e9-a832d377f520" />
<img width="3822" height="1956" alt="parodymaps2" src="https://github.com/user-attachments/assets/24253cab-6cdb-4983-ab85-a69fa3cd6ec1" />



## Features

- 🗺️ **Interactive Map**: Built with React Leaflet and OpenStreetMap tiles
- 🚗 **Path Comparison**: A* shortest path vs heuristic longest path algorithms
- ✏️ **Draw Mode**: Add custom nodes and roads with undo/redo functionality
- 🎛️ **Customizable Routing**: Adjust speed, time budget, and path preferences
- 📊 **Real-time Stats**: Distance, travel time, and "time wasted" calculations
- 💾 **Export/Import**: Save and load your custom maps as JSON
- 🌐 **OSM Integration**: Load real road data via Overpass API proxy

## Quick Start

### Prerequisites
- Node.js 16+ and npm

### Installation & Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Start the backend server** (Overpass proxy):
   ```bash
   npm run server
   ```
   This starts the proxy server on port 3001 that fetches OpenStreetMap data.

3. **Start the frontend** (in a new terminal):
   ```bash
   npm run dev
   ```
   This starts the Vite dev server on port 5173.

4. **Open your browser:**
   Navigate to `http://localhost:5173`

## How to Use

### Loading Data
- Click **"Load OSM (demo bbox via proxy)"** to load real road data from Vancouver area
- Or **import a JSON file** (graph JSON or OSM GeoJSON format)

### Finding Paths
1. Click two nodes on the map to set start and end points
2. The app will automatically calculate:
   - **Shortest path** (blue line) - optimal distance
   - **Longest path** (red line) - maximum detour using heuristic algorithm

### Draw Mode
Toggle **"Draw Mode"** to:
- **Add nodes**: Click anywhere on the map
- **Add roads**: Click two nodes to connect them
- **One-way roads**: Toggle the one-way option for directed edges
- **Undo/Redo**: Use the undo/redo buttons to manage your edits

### Customization
Adjust these parameters in the control panel:
- **Speed (km/h)**: Your travel speed for time calculations
- **Time budget (ms)**: How long to spend finding the longest path
- **Restarts**: Number of algorithm restarts for better results
- **Beam width**: Search breadth for the longest path algorithm
- **Avoid highways**: Bias against major roads (0-1 slider)
- **Maximize scenery**: Prefer residential/tertiary roads (0-1 slider)

## Technical Details

- **Frontend**: React 18 + TypeScript + Vite
- **Maps**: Leaflet + React-Leaflet
- **Styling**: Tailwind CSS (via CDN)
- **Backend**: Express.js proxy for Overpass API
- **Algorithms**: 
  - Shortest path: A* with haversine distance heuristic
  - Longest path: Multi-restart DFS with beam pruning (NP-complete problem)

## Development

### Available Scripts
- `npm run dev` - Start Vite development server
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm run server` - Start Overpass proxy server

### Project Structure
```
src/
├── App.tsx          # Main application component
├── main.tsx         # React entry point
server.js            # Express proxy server
index.html           # HTML template
```

## Notes

- The longest path problem is NP-complete, so this uses a heuristic approach
- Results are not guaranteed to be optimal but provide good approximations
- The Overpass proxy caches responses for 5 minutes to improve performance
- Tailwind CSS is loaded via CDN for convenience

## Contributing

Feel free to submit issues and enhancement requests!
