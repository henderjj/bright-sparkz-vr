import { AssetType, defineAssets } from '@iwsdk/core';
import { createRoom, createTable } from './scene-assets/race-room.scene-asset.js';

const publicAssetUrl = (filePath: string): string => `${import.meta.env.BASE_URL}${filePath.replace(/^\/+/u, '')}`;

export default defineAssets({
  'race-room': createRoom(),
  'track-table': createTable(),
  // The players' hands (docs/hands.md): the game is playable before they arrive.
  'hand-skin': { url: publicAssetUrl('textures/hand-skin.jpg'), type: AssetType.Texture, priority: 'background', name: 'Hand Skin' },
  'hand-bumps': {
    url: publicAssetUrl('textures/hand-normal.png'),
    type: AssetType.Texture,
    priority: 'background',
    name: 'Hand Skin Bumps',
  },
  'start-panel': {
    url: publicAssetUrl('ui/start.uikitml'),
    type: AssetType.UIKitML,
    name: 'Start Screen',
  },
  'menu-panel': {
    url: publicAssetUrl('ui/menu.uikitml'),
    type: AssetType.UIKitML,
    name: 'Game Menu',
  },
  'tracks-panel': {
    url: publicAssetUrl('ui/tracks.uikitml'),
    type: AssetType.UIKitML,
    name: 'Tracks',
  },
});
