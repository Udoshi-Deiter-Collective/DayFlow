import { createMemoryDriver } from './memory-safety-driver.js';
import { describeSafetyStore } from './safety-store-cases.js';

describeSafetyStore('memory safety store', createMemoryDriver);
