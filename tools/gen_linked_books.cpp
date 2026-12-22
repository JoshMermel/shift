#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <queue>
#include <random>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using namespace std;

static constexpr int DR[4] = {-1, 1, 0, 0};
static constexpr int DC[4] = {0, 0, -1, 1};
static constexpr char DCH[4] = {'U', 'D', 'L', 'R'};

struct Level {
    int size = 5;
    bool ice = false;
    int linkDr = 0;
    int linkDc = 1; // pawn 0 is anchor, pawn 1 is anchor + (linkDr, linkDc)
    vector<int> walls;
    array<int, 4> startPos{}; // 0,1 linked; 2,3 free
    array<int, 4> goalPos{};  // 0,1 linked goal offset; 2,3 free
    int opt = 0;
    int unlinkedOpt = 0;
    int snags = 0;
    int optPaths = 0;
    int firstMoves = 0;
    string solution;
    double quality = 0.0;
};

static inline bool isConnected(const uint8_t* walls, int S, int openCount) {
    int N = S * S;
    int first = -1;
    for (int i = 0; i < N; i++) {
        if (!walls[i]) {
            first = i;
            break;
        }
    }
    if (first < 0) return false;
    uint8_t seen[64] = {0};
    int q[64];
    int qh = 0, qt = 0;
    seen[first] = 1;
    q[qt++] = first;
    while (qh < qt) {
        int u = q[qh++];
        int r = u / S, c = u % S;
        for (int d = 0; d < 4; d++) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int v = nr * S + nc;
                if (!walls[v] && !seen[v]) {
                    seen[v] = 1;
                    q[qt++] = v;
                }
            }
        }
    }
    return qt == openCount;
}

// Rigid-body fixed-point step for 3 units: unit 0 = [0,1] (linked), unit 1 = [2], unit 2 = [3].
// Returns packed 15-bit key (a0 | (p2 << 5) | (p3 << 10)).
static inline int stepLinked3(int key, int S, const uint8_t* walls, bool ice, int linkOff, int dir, int* outSnag = nullptr) {
    int a0 = key & 31;
    int p2 = (key >> 5) & 31;
    int p3 = (key >> 10) & 31;
    int pos[4] = {a0, a0 + linkOff, p2, p3};

    int dr = DR[dir], dc = DC[dir];
    int stepOff = dr * S + dc;
    int maxTicks = ice ? (S - 1) : 1;

    static constexpr int unitMembers[3][2] = {{0, 1}, {2, -1}, {3, -1}};
    static constexpr int unitSize[3] = {2, 1, 1};

    int snagFound = 0;
    for (int tick = 0; tick < maxTicks; tick++) {
        uint8_t canMove[3] = {1, 1, 1};
        uint8_t halfOk[2] = {1, 1};

        for (int u = 0; u < 3; u++) {
            for (int k = 0; k < unitSize[u]; k++) {
                int p = pos[unitMembers[u][k]];
                int nr = p / S + dr, nc = p % S + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S || walls[nr * S + nc]) {
                    canMove[u] = 0;
                    if (u == 0) halfOk[k] = 0;
                }
            }
        }

        bool changed = true;
        while (changed) {
            changed = false;
            uint8_t statOcc[64] = {0};
            for (int u = 0; u < 3; u++) {
                if (!canMove[u]) {
                    for (int k = 0; k < unitSize[u]; k++) statOcc[pos[unitMembers[u][k]]] = 1;
                }
            }
            for (int u = 0; u < 3; u++) {
                if (!canMove[u]) continue;
                for (int k = 0; k < unitSize[u]; k++) {
                    int np = pos[unitMembers[u][k]] + stepOff;
                    if (statOcc[np]) {
                        canMove[u] = 0;
                        if (u == 0) halfOk[k] = 0;
                        changed = true;
                        break;
                    }
                }
            }
        }

        if (tick == 0 && !canMove[0] && (halfOk[0] ^ halfOk[1])) {
            snagFound = 1;
        }

        bool any = false;
        for (int u = 0; u < 3; u++) {
            if (!canMove[u]) continue;
            any = true;
            for (int k = 0; k < unitSize[u]; k++) pos[unitMembers[u][k]] += stepOff;
        }
        if (!any) break;
    }

    if (outSnag) *outSnag = snagFound;
    return pos[0] | (pos[2] << 5) | (pos[3] << 10);
}

// Fast unlinked solver (4 distinct colored pawns, bounded depth < limitOpt) to verify link-essentiality.
// Returns true if solvable in STRICTLY fewer than limitOpt moves when unlinked!
static bool solvableFasterUnlinked(
    const uint8_t* walls,
    int S,
    bool ice,
    const array<int, 4>& startPos,
    const array<int, 4>& goalPos,
    int limitOpt
) {
    auto pack4 = [](const array<int, 4>& p) -> int {
        return p[0] | (p[1] << 5) | (p[2] << 10) | (p[3] << 15);
    };
    int startKey = pack4(startPos);
    int goalKey = pack4(goalPos);
    if (startKey == goalKey) return true;

    // Precompute open-grid BFS distances for admissible Classic A* heuristic.
    int N = S * S;
    int gdist[25][25];
    if (!ice) {
        for (int s = 0; s < N; s++) {
            for (int t = 0; t < N; t++) gdist[s][t] = 99;
            if (walls[s]) continue;
            gdist[s][s] = 0;
            int q[32], qh = 0, qt = 0;
            q[qt++] = s;
            while (qh < qt) {
                int u = q[qh++];
                int r = u / S, c = u % S;
                for (int d = 0; d < 4; d++) {
                    int nr = r + DR[d], nc = c + DC[d];
                    if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                        int v = nr * S + nc;
                        if (!walls[v] && gdist[s][v] == 99) {
                            gdist[s][v] = gdist[s][u] + 1;
                            q[qt++] = v;
                        }
                    }
                }
            }
        }
    }

    auto step4 = [&](int key, int dir) -> int {
        int pos[4] = {key & 31, (key >> 5) & 31, (key >> 10) & 31, (key >> 15) & 31};
        int dr = DR[dir], dc = DC[dir];
        int ord[4] = {0, 1, 2, 3};
        for (int i = 1; i < 4; i++) {
            int id = ord[i];
            int pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
            int j = i - 1;
            while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
                ord[j + 1] = ord[j];
                j--;
            }
            ord[j + 1] = id;
        }
        uint8_t occ[32] = {0};
        int nxt[4];
        for (int k = 0; k < 4; k++) {
            int i = ord[k];
            int r = pos[i] / S, c = pos[i] % S;
            if (ice) {
                while (true) {
                    int nr = r + dr, nc = c + dc;
                    if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                    int np = nr * S + nc;
                    if (walls[np] || occ[np]) break;
                    r = nr;
                    c = nc;
                }
            } else {
                int nr = r + dr, nc = c + dc;
                if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                    int np = nr * S + nc;
                    if (!walls[np] && !occ[np]) {
                        r = nr;
                        c = nc;
                    }
                }
            }
            int fp = r * S + c;
            occ[fp] = 1;
            nxt[i] = fp;
        }
        return nxt[0] | (nxt[1] << 5) | (nxt[2] << 10) | (nxt[3] << 15);
    };

    if (ice) {
        unordered_map<int, uint8_t> dist;
        dist.reserve(4096);
        vector<int> q;
        q.reserve(4096);
        dist[startKey] = 0;
        q.push_back(startKey);
        size_t qh = 0;
        while (qh < q.size() && dist.size() < 45000) {
            int u = q[qh++];
            uint8_t d = dist[u];
            if (d + 1 >= limitOpt) continue;
            for (int dir = 0; dir < 4; dir++) {
                int v = step4(u, dir);
                if (v == goalKey) return true;
                if (v != u && dist.find(v) == dist.end()) {
                    dist[v] = d + 1;
                    q.push_back(v);
                }
            }
        }
        return false;
    }

    // Classic A* bounded strictly by f < limitOpt.
    auto heur = [&](int key) -> int {
        int h = 0;
        for (int i = 0; i < 4; i++) {
            int d = gdist[(key >> (5 * i)) & 31][goalPos[i]];
            if (d > h) h = d;
        }
        return h;
    };

    int h0 = heur(startKey);
    if (h0 >= limitOpt) return false;
    vector<vector<int>> buckets(limitOpt);
    unordered_map<int, uint8_t> gMap;
    gMap.reserve(8192);
    gMap[startKey] = 0;
    buckets[h0].push_back(startKey);

    int expanded = 0;
    for (int f = h0; f < limitOpt; f++) {
        for (size_t bi = 0; bi < buckets[f].size(); bi++) {
            int u = buckets[f][bi];
            int g = gMap[u];
            if (g + heur(u) > f) continue;
            if (u == goalKey) return true;
            if (++expanded > 40000) return false;
            for (int dir = 0; dir < 4; dir++) {
                int v = step4(u, dir);
                if (v == u) continue;
                int ng = g + 1;
                if (ng >= limitOpt) continue;
                auto it = gMap.find(v);
                if (it == gMap.end() || ng < it->second) {
                    int nf = ng + heur(v);
                    if (nf < limitOpt) {
                        if (v == goalKey) return true;
                        gMap[v] = static_cast<uint8_t>(ng);
                        buckets[nf].push_back(v);
                    }
                }
            }
        }
    }
    return false;
}

static bool isGreedySolvableLinked(
    const uint8_t* walls,
    int S,
    bool ice,
    int linkOff,
    int startKey,
    int goalKey,
    int maxSteps
) {
    int g0 = goalKey & 31, g1 = g0 + linkOff, g2 = (goalKey >> 5) & 31, g3 = (goalKey >> 10) & 31;
    int gp[4] = {g0, g1, g2, g3};
    unordered_set<int> seen;
    seen.insert(startKey);
    int cur = startKey;

    auto manh = [&](int key) -> int {
        int a0 = key & 31;
        int p[4] = {a0, a0 + linkOff, (key >> 5) & 31, (key >> 10) & 31};
        int sum = 0;
        for (int i = 0; i < 4; i++) {
            sum += abs(p[i] / S - gp[i] / S) + abs(p[i] % S - gp[i] % S);
        }
        return sum;
    };

    for (int step = 0; step < maxSteps; step++) {
        int bestSc = 1e9;
        int bestNext = -1;
        for (int d = 0; d < 4; d++) {
            int nxt = stepLinked3(cur, S, walls, ice, linkOff, d);
            if (nxt == goalKey) return true;
            if (seen.count(nxt)) continue;
            int sc = manh(nxt);
            if (sc < bestSc) {
                bestSc = sc;
                bestNext = nxt;
            }
        }
        if (bestNext < 0) return false;
        seen.insert(bestNext);
        cur = bestNext;
    }
    return false;
}

static vector<Level> generateLinkedBook(bool ice, int targetCount, int minOpt, int maxOpt, uint32_t seed) {
    constexpr int S = 5;
    constexpr int N = S * S;
    constexpr int MAX_STATE = 1 << 15; // 32768
    mt19937 rng(seed);

    static int16_t distArr[MAX_STATE];
    static int32_t parentArr[MAX_STATE];
    static int8_t parentDir[MAX_STATE];
    static uint8_t optPathsArr[MAX_STATE];
    static uint8_t firstMaskArr[MAX_STATE];
    static uint8_t revSeen[MAX_STATE];

    vector<Level> pool;
    unordered_set<string> seenSigs;

    int boardsTried = 0;
    int desiredPool = targetCount * 3;
    auto t0 = chrono::steady_clock::now();

    while (static_cast<int>(pool.size()) < desiredPool && boardsTried < 25000) {
        boardsTried++;
        bool vertical = (boardsTried % 2 == 1);
        int linkDr = vertical ? 1 : 0;
        int linkDc = vertical ? 0 : 1;
        int linkOff = linkDr * S + linkDc;

        uint8_t walls[25] = {0};
        int nWalls = ice ? (3 + rng() % 4) : (4 + rng() % 4); // Classic 4..7 walls, Ice 3..6 walls
        int placed = 0;
        for (int tries = 0; tries < 80 && placed < nWalls; tries++) {
            int c = rng() % N;
            if (!walls[c]) {
                walls[c] = 1;
                placed++;
            }
        }
        if (!isConnected(walls, S, N - placed)) continue;

        // Valid anchor cells for the 1x2 linked pair
        vector<int> validAnchors;
        for (int r = 0; r < S - linkDr; r++) {
            for (int c = 0; c < S - linkDc; c++) {
                int a = r * S + c;
                if (!walls[a] && !walls[a + linkOff]) validAnchors.push_back(a);
            }
        }
        if (validAnchors.size() < 4) continue;
        int a0 = validAnchors[rng() % validAnchors.size()];
        int a1 = a0 + linkOff;

        vector<int> freeCells;
        for (int i = 0; i < N; i++) {
            if (!walls[i] && i != a0 && i != a1) freeCells.push_back(i);
        }
        if (freeCells.size() < 4) continue;
        shuffle(freeCells.begin(), freeCells.end(), rng);
        int p2 = freeCells[0], p3 = freeCells[1];

        int startKey = a0 | (p2 << 5) | (p3 << 10);

        // Full exact forward BFS over all reachable states of this 3-unit system!
        vector<int> visited;
        visited.reserve(4096);
        distArr[startKey] = 0;
        parentArr[startKey] = -1;
        parentDir[startKey] = -1;
        optPathsArr[startKey] = 1;
        firstMaskArr[startKey] = 0;
        visited.push_back(startKey);

        // Build reverse adjacency only if Classic (for zero dead-end check)
        size_t qh = 0;
        while (qh < visited.size()) {
            int u = visited[qh++];
            int du = distArr[u];
            if (du >= maxOpt + 2) continue;
            for (int d = 0; d < 4; d++) {
                int v = stepLinked3(u, S, walls, ice, linkOff, d);
                if (v == u) continue;
                int fbit = (du == 0) ? (1 << d) : firstMaskArr[u];
                if (distArr[v] == 0 && v != startKey) {
                    distArr[v] = static_cast<int16_t>(du + 1);
                    parentArr[v] = u;
                    parentDir[v] = static_cast<int8_t>(d);
                    optPathsArr[v] = optPathsArr[u];
                    firstMaskArr[v] = static_cast<uint8_t>(fbit);
                    visited.push_back(v);
                } else if (distArr[v] == du + 1) {
                    int np = static_cast<int>(optPathsArr[v]) + static_cast<int>(optPathsArr[u]);
                    optPathsArr[v] = static_cast<uint8_t>(min(15, np));
                    firstMaskArr[v] |= static_cast<uint8_t>(fbit);
                }
            }
        }

        // Pick best candidate goal from visited states in [minOpt, maxOpt]
        int bestGoal = -1;
        double bestScore = -1e9;
        int bestSnags = 0;
        string bestSol;

        vector<int> cands;
        for (int v : visited) {
            int d = distArr[v];
            if (d < minOpt || d > maxOpt) continue;
            if (optPathsArr[v] > 2) continue; // Crispness: at most 2 optimal paths!
            if (__builtin_popcount(firstMaskArr[v]) != 1) continue; // Unique first move!
            int ga0 = v & 31, gp2 = (v >> 5) & 31, gp3 = (v >> 10) & 31;
            int onGoal = (ga0 == a0 ? 2 : 0) + (gp2 == p2 ? 1 : 0) + (gp3 == p3 ? 1 : 0);
            if (onGoal > 1) continue;
            cands.push_back(v);
        }

        if (!cands.empty()) {
            // Sample up to 6 crisp candidates per board
            shuffle(cands.begin(), cands.end(), rng);
            int limit = min<int>(6, cands.size());
            for (int ci = 0; ci < limit; ci++) {
                int gKey = cands[ci];
                int d = distArr[gKey];

                // Anti-greedy check
                if (d >= 6 && isGreedySolvableLinked(walls, S, ice, linkOff, startKey, gKey, d + 1)) {
                    continue;
                }

                // Reconstruct solution & count link-snag events
                string sol;
                sol.reserve(d);
                int cur = gKey;
                while (cur != startKey) {
                    sol.push_back(DCH[parentDir[cur]]);
                    cur = parentArr[cur];
                }
                reverse(sol.begin(), sol.end());

                int snags = 0;
                int sim = startKey;
                for (char ch : sol) {
                    int dir = (ch == 'U' ? 0 : ch == 'D' ? 1 : ch == 'L' ? 2 : 3);
                    int sn = 0;
                    sim = stepLinked3(sim, S, walls, ice, linkOff, dir, &sn);
                    snags += sn;
                }
                if (snags < (ice ? 1 : 2)) continue;

                // Link-essentiality ablation: MUST be strictly faster when unlinked!
                array<int, 4> sp = {a0, a1, p2, p3};
                int ga0 = gKey & 31, gp2 = (gKey >> 5) & 31, gp3 = (gKey >> 10) & 31;
                array<int, 4> gp = {ga0, ga0 + linkOff, gp2, gp3};
                if (!solvableFasterUnlinked(walls, S, ice, sp, gp, d)) continue;

                // Zero dead-ends check for Classic (verify every reachable state can still reach gKey)
                if (!ice) {
                    // Build reverse graph on visited states (bounded to same reachable component)
                    unordered_map<int, vector<int>> rev;
                    rev.reserve(visited.size() * 2);
                    for (int u : visited) {
                        for (int dir = 0; dir < 4; dir++) {
                            int v = stepLinked3(u, S, walls, false, linkOff, dir);
                            if (v != u) rev[v].push_back(u);
                        }
                    }
                    vector<int> rq;
                    rq.reserve(visited.size());
                    revSeen[gKey] = 1;
                    rq.push_back(gKey);
                    for (size_t rqh = 0; rqh < rq.size(); rqh++) {
                        int u = rq[rqh];
                        auto it = rev.find(u);
                        if (it == rev.end()) continue;
                        for (int prev : it->second) {
                            if (!revSeen[prev]) {
                                revSeen[prev] = 1;
                                rq.push_back(prev);
                            }
                        }
                    }
                    bool hasDeadEnd = false;
                    for (int u : visited) {
                        if (!revSeen[u]) {
                            hasDeadEnd = true;
                            break;
                        }
                    }
                    for (int u : rq) revSeen[u] = 0;
                    if (hasDeadEnd) continue;
                }

                double score = (optPathsArr[gKey] == 1 ? 30.0 : 15.0) + snags * 6.0 + d * 1.5;
                if (score > bestScore) {
                    bestScore = score;
                    bestGoal = gKey;
                    bestSnags = snags;
                    bestSol = sol;
                }
            }
        }

        if (bestGoal >= 0) {
            Level lv;
            lv.size = S;
            lv.ice = ice;
            lv.linkDr = linkDr;
            lv.linkDc = linkDc;
            for (int i = 0; i < N; i++) {
                if (walls[i]) lv.walls.push_back(i);
            }
            int ga0 = bestGoal & 31, gp2 = (bestGoal >> 5) & 31, gp3 = (bestGoal >> 10) & 31;
            lv.startPos = {a0, a1, p2, p3};
            lv.goalPos = {ga0, ga0 + linkOff, gp2, gp3};
            lv.opt = distArr[bestGoal];
            lv.snags = bestSnags;
            lv.optPaths = optPathsArr[bestGoal];
            lv.firstMoves = __builtin_popcount(firstMaskArr[bestGoal]);
            lv.solution = bestSol;
            lv.quality = bestScore;

            string sig;
            for (int w : lv.walls) sig += to_string(w) + ",";
            sig += "|";
            for (int p : lv.startPos) sig += to_string(p) + ",";
            sig += "|";
            for (int g : lv.goalPos) sig += to_string(g) + ",";

            if (!seenSigs.count(sig)) {
                seenSigs.insert(sig);
                pool.push_back(std::move(lv));
            }
        }

        // Clean distArr for visited states only!
        for (int v : visited) distArr[v] = 0;
    }

    // Select 100 levels with a sawtooth difficulty curve from easy -> hard!
    sort(pool.begin(), pool.end(), [](const Level& a, const Level& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    vector<Level> selected;
    if (static_cast<int>(pool.size()) <= targetCount) {
        selected = pool;
    } else {
        // Group by opt and pick evenly across the depth range, then apply sawtooth ordering.
        vector<bool> used(pool.size(), false);
        // First 5 levels: gentlest intro
        for (size_t i = 0; i < pool.size() && static_cast<int>(selected.size()) < targetCount; i++) {
            // Evenly stride through sorted pool so we cover minOpt..maxOpt smoothly
            size_t idx = (i * pool.size()) / targetCount;
            while (idx < pool.size() && used[idx]) idx++;
            if (idx < pool.size()) {
                used[idx] = true;
                selected.push_back(pool[idx]);
            }
        }
        // Apply gentle 10-level sawtooth waves after the first 5 tutorial levels
        for (int start = 5; start + 10 <= static_cast<int>(selected.size()); start += 10) {
            // Keep ascending within each wave, with small breather at wave start
            sort(selected.begin() + start, selected.begin() + start + 10, [](const Level& a, const Level& b) {
                return a.opt < b.opt;
            });
        }
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    int minD = 99, maxD = 0, uniqueCnt = 0;
    double sumSnags = 0;
    for (const auto& lv : selected) {
        minD = min(minD, lv.opt);
        maxD = max(maxD, lv.opt);
        if (lv.optPaths == 1) uniqueCnt++;
        sumSnags += lv.snags;
    }
    cout << (ice ? "[Ice] " : "[Classic] ") << "5x5 Linked Pair: " << selected.size()
         << " levels (pool " << pool.size() << " from " << boardsTried << " boards in " << ms << "ms) | "
         << "opt " << minD << ".." << maxD
         << " | unique=" << uniqueCnt << "/" << selected.size()
         << " | avgSnags=" << fixed << setprecision(2) << (selected.empty() ? 0.0 : sumSnags / selected.size())
         << "\n";

    return selected;
}

static void writeBookJson(ostream& out, int id, const string& mode, const string& slug, const string& name, const string& subtitle, const vector<Level>& levels) {
    out << "{\n";
    out << "  \"id\": " << id << ",\n";
    out << "  \"mode\": \"" << mode << "\",\n";
    out << "  \"slug\": \"" << slug << "\",\n";
    out << "  \"name\": \"" << name << "\",\n";
    out << "  \"subtitle\": \"" << subtitle << "\",\n";
    out << "  \"size\": 5,\n";
    out << "  \"colors\": 4,\n";
    out << "  \"levels\": [\n";
    for (size_t i = 0; i < levels.size(); i++) {
        const auto& lv = levels[i];
        out << "    {\"id\":" << (i + 1)
            << ",\"size\":" << lv.size
            << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\""
            << ",\"walls\":[";
        for (size_t j = 0; j < lv.walls.size(); j++) {
            if (j) out << ",";
            out << lv.walls[j];
        }
        out << "],\"pawns\":[";
        for (int j = 0; j < 4; j++) {
            if (j) out << ",";
            out << "[" << j << "," << lv.startPos[j] << "]";
        }
        out << "],\"goals\":[";
        for (int j = 0; j < 4; j++) {
            if (j) out << ",";
            out << "[" << j << "," << lv.goalPos[j] << "]";
        }
        out << "],\"links\":[[0,1]]}";
        if (i + 1 < levels.size()) out << ",";
        out << "\n";
    }
    out << "  ]\n";
    out << "}";
}

int main() {
    auto classicLevels = generateLinkedBook(false, 100, 6, 15, 20261221u);
    auto iceLevels = generateLinkedBook(true, 100, 5, 13, 20261222u);

    ofstream out("/tmp/linked_books.json");
    out << "{\n  \"classic\": ";
    writeBookJson(out, 11, "classic", "classic-5x5-linked", "5×5 · Linked Pair", "4 colors · 1 rigid pair", classicLevels);
    out << ",\n  \"ice\": ";
    writeBookJson(out, 109, "ice", "ice-5x5-linked", "5×5 · Linked Pair", "4 colors · 1 rigid pair", iceLevels);
    out << "\n}\n";
    return 0;
}
