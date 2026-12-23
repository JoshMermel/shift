#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>
#include <numeric>
#include <random>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using namespace std;

static constexpr int DR[4] = {-1, 1, 0, 0};
static constexpr int DC[4] = {0, 0, -1, 1};
static constexpr char DCH[4] = {'U', 'D', 'L', 'R'};

static inline bool isConnected(const uint8_t* walls, int S, int openCount) {
    int N = S * S;
    int first = -1;
    for (int i = 0; i < N; i++) {
        if (!walls[i]) { first = i; break; }
    }
    if (first < 0) return false;
    uint8_t seen[64] = {0};
    int q[64], qh = 0, qt = 0;
    seen[first] = 1;
    q[qt++] = first;
    while (qh < qt) {
        int u = q[qh++];
        int r = u / S, c = u % S;
        for (int d = 0; d < 4; d++) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int v = nr * S + nc;
                if (!walls[v] && !seen[v]) { seen[v] = 1; q[qt++] = v; }
            }
        }
    }
    return qt == openCount;
}

static inline int nextWarpCell(
    int pos,
    int S,
    int dir,
    const uint8_t* walls,
    uint8_t wrapRowMask,
    uint8_t wrapColMask,
    bool* wrappedOut = nullptr
) {
    int r = pos / S, c = pos % S;
    int nr = r + DR[dir], nc = c + DC[dir];
    bool wrapped = false;
    if (nc < 0 || nc >= S) {
        if ((wrapRowMask >> r) & 1u) {
            nc = (nc + S) % S;
            wrapped = true;
        } else {
            return -1;
        }
    }
    if (nr < 0 || nr >= S) {
        if ((wrapColMask >> c) & 1u) {
            nr = (nr + S) % S;
            wrapped = true;
        } else {
            return -1;
        }
    }
    int np = nr * S + nc;
    if (walls[np]) return -1;
    if (wrappedOut) *wrappedOut = wrapped;
    return np;
}

static inline uint32_t stepWarp(
    uint32_t state,
    int S,
    int P,
    bool isIce,
    const uint8_t* walls,
    uint8_t wrapRowMask,
    uint8_t wrapColMask,
    int dir,
    bool* didWrapOut = nullptr
) {
    int pos[4];
    for (int i = 0; i < P; i++) pos[i] = (state >> (5 * i)) & 31;

    int maxTicks = isIce ? (S * 2) : 1;
    bool anyWrapped = false;
    int movedSteps[4] = {0, 0, 0, 0};

    for (int tick = 0; tick < maxTicks; tick++) {
        int target[4];
        uint8_t canMove[4] = {0, 0, 0, 0};
        uint8_t stepWrap[4] = {0, 0, 0, 0};
        for (int i = 0; i < P; i++) {
            if (isIce && movedSteps[i] >= S) {
                target[i] = pos[i];
                continue;
            }
            bool w = false;
            int np = nextWarpCell(pos[i], S, dir, walls, wrapRowMask, wrapColMask, &w);
            if (np < 0) {
                target[i] = pos[i];
            } else {
                target[i] = np;
                canMove[i] = 1;
                stepWrap[i] = w ? 1 : 0;
            }
        }

        bool changed = true;
        while (changed) {
            changed = false;
            uint8_t statOcc[32] = {0};
            for (int i = 0; i < P; i++) {
                if (!canMove[i]) statOcc[pos[i]] = 1;
            }
            for (int i = 0; i < P; i++) {
                if (canMove[i] && statOcc[target[i]]) {
                    canMove[i] = 0;
                    changed = true;
                }
            }
        }

        bool anyMoved = false;
        for (int i = 0; i < P; i++) {
            if (canMove[i]) {
                pos[i] = target[i];
                movedSteps[i]++;
                anyMoved = true;
                if (stepWrap[i]) anyWrapped = true;
            }
        }
        if (!anyMoved) break;
    }

    if (didWrapOut) *didWrapOut = anyWrapped;
    uint32_t res = 0;
    for (int i = 0; i < P; i++) res |= (uint32_t(pos[i]) << (5 * i));
    return res;
}

static inline bool solvableNoWrapWithin(
    const uint8_t* walls,
    int S,
    int P,
    bool isIce,
    uint32_t startKey,
    uint32_t goalKey,
    int maxDepth
) {
    if (startKey == goalKey) return true;
    unordered_set<uint32_t> vis;
    vis.reserve(4096);
    vis.insert(startKey);
    vector<pair<uint32_t, int>> q;
    q.reserve(4096);
    q.push_back({startKey, 0});
    size_t qh = 0;
    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int dir = 0; dir < 4; dir++) {
            uint32_t v = stepWarp(u, S, P, isIce, walls, 0, 0, dir);
            if (v == goalKey) return true;
            if (v != u && vis.insert(v).second) {
                if (vis.size() > 60000) return true;
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

struct WarpLevel {
    int size = 4;
    bool isIce = false;
    vector<int> walls;
    vector<int> wrapRows;
    vector<int> wrapCols;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int wraps = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static vector<WarpLevel> generateWarpBook(
    const string& label,
    int S,
    int P,
    bool isIce,
    int minWalls,
    int maxWalls,
    int minOpt,
    int maxOpt,
    int targetCount,
    int maxAttempts,
    uint64_t seed
) {
    mt19937_64 rng(seed);
    int N = S * S;

    vector<WarpLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        // Choose 1 or 2 wrap lanes (either 1 row, 1 col, or 1 row + 1 col — clean & readable!)
        uint8_t rowMask = 0, colMask = 0;
        vector<int> wRows, wCols;
        int pattern = (int)(rng() % 3); // 0: 1 row, 1: 1 col, 2: 1 row + 1 col
        if (pattern == 0 || pattern == 2) {
            int r = (int)(rng() % S);
            rowMask |= (1u << r);
            wRows.push_back(r);
        }
        if (pattern == 1 || pattern == 2) {
            int c = (int)(rng() % S);
            colMask |= (1u << c);
            wCols.push_back(c);
        }

        // Forbid placing permanent walls at tunnel mouth cells so every tunnel opening is visibly open!
        uint8_t mouthForbidden[32] = {0};
        for (int r : wRows) {
            mouthForbidden[r * S + 0] = 1;
            mouthForbidden[r * S + (S - 1)] = 1;
        }
        for (int c : wCols) {
            mouthForbidden[0 * S + c] = 1;
            mouthForbidden[(S - 1) * S + c] = 1;
        }

        vector<int> wallCands;
        for (int i = 0; i < N; i++) if (!mouthForbidden[i]) wallCands.push_back(i);
        int nWalls = minWalls + (int)(rng() % (maxWalls - minWalls + 1));
        if ((int)wallCands.size() < nWalls) continue;
        shuffle(wallCands.begin(), wallCands.end(), rng);

        uint8_t walls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) {
            walls[wallCands[i]] = 1;
            wallList.push_back(wallCands[i]);
        }
        if (!isConnected(walls, S, N - nWalls)) continue;

        // In Ice mode, require at least 1 interior wall on every wrap lane so sliding through a tunnel hits a clear visible stop!
        if (isIce) {
            bool laneOk = true;
            for (int r : wRows) {
                bool hasW = false;
                for (int c = 1; c < S - 1; c++) if (walls[r * S + c]) hasW = true;
                if (!hasW) { laneOk = false; break; }
            }
            for (int c : wCols) {
                bool hasW = false;
                for (int r = 1; r < S - 1; r++) if (walls[r * S + c]) hasW = true;
                if (!hasW) { laneOk = false; break; }
            }
            if (!laneOk) continue;
        }

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!walls[i]) openCells.push_back(i);
        if ((int)openCells.size() < P + 3) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int startPos[4];
        uint32_t startKey = 0;
        for (int i = 0; i < P; i++) {
            startPos[i] = openCells[i];
            startKey |= (uint32_t(startPos[i]) << (5 * i));
        }

        unordered_map<uint32_t, int> dist;
        unordered_map<uint32_t, uint32_t> parent;
        unordered_map<uint32_t, int> pdir;
        unordered_map<uint32_t, int> paths;
        unordered_map<uint32_t, int> wrapCnt;
        dist.reserve(16384);
        parent.reserve(16384);
        pdir.reserve(16384);
        paths.reserve(16384);
        wrapCnt.reserve(16384);

        vector<uint32_t> q;
        q.reserve(16384);
        dist[startKey] = 0;
        paths[startKey] = 1;
        wrapCnt[startKey] = 0;
        q.push_back(startKey);

        size_t qh = 0;
        int maxNodes = isIce ? 20000 : 28000;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= maxOpt) continue;
            int pu = paths[u];
            int wu = wrapCnt[u];
            for (int dir = 0; dir < 4; dir++) {
                bool wrapped = false;
                uint32_t v = stepWarp(u, S, P, isIce, walls, rowMask, colMask, dir, &wrapped);
                if (v == u) continue;
                int nw = wu + (wrapped ? 1 : 0);
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    wrapCnt[v] = nw;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    if (nw > wrapCnt[v]) {
                        wrapCnt[v] = nw;
                        parent[v] = u;
                        pdir[v] = dir;
                    }
                }
            }
        }

        WarpLevel bestCand;
        bool found = false;
        vector<pair<uint32_t, int>> cands;
        for (const auto& [st, d] : dist) {
            if (d >= minOpt && d <= maxOpt && wrapCnt[st] >= 1) {
                cands.push_back({st, d});
            }
        }
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        for (const auto& [goalKey, opt] : cands) {
            if (checked >= 40) break;
            int alreadyOnGoal = 0;
            int gpos[4];
            for (int i = 0; i < P; i++) {
                gpos[i] = (goalKey >> (5 * i)) & 31;
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
            }
            if (alreadyOnGoal > 1) continue;
            checked++;

            // Ablation: closing all wrap lanes must NOT allow solving in <= opt moves!
            if (solvableNoWrapWithin(walls, S, P, isIce, startKey, goalKey, opt)) continue;

            // If there are 2 wrap lanes (row + col), prefer levels where BOTH are genuinely needed or at least 1 is essential
            string sol;
            uint32_t cur = goalKey;
            while (cur != startKey) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());

            int dirMask = 0;
            for (char ch : sol) {
                if (ch == 'U') dirMask |= 1;
                else if (ch == 'D') dirMask |= 2;
                else if (ch == 'L') dirMask |= 4;
                else if (ch == 'R') dirMask |= 8;
            }
            if (__builtin_popcount(dirMask) < 3) continue;

            // Check if a 2-lane puzzle actually uses both lanes; if one lane is totally unused, trim it!
            bool usedRow = false, usedCol = false;
            {
                uint32_t st = startKey;
                for (char ch : sol) {
                    int d = (ch == 'U' ? 0 : ch == 'D' ? 1 : ch == 'L' ? 2 : 3);
                    bool w = false;
                    st = stepWarp(st, S, P, isIce, walls, rowMask, colMask, d, &w);
                    if (w) {
                        if (d == 2 || d == 3) usedRow = true;
                        else usedCol = true;
                    }
                }
            }
            if (!wRows.empty() && !wCols.empty() && (!usedRow || !usedCol)) continue;

            int op = paths[goalKey];
            int wc = wrapCnt[goalKey];
            double qscore = opt * 2.2 + min(wc, 4) * 2.8 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;
            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.size = S;
                bestCand.isIce = isIce;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.wrapRows = wRows;
                bestCand.wrapCols = wCols;
                bestCand.pawns.clear();
                bestCand.goals.clear();
                for (int i = 0; i < P; i++) {
                    bestCand.pawns.push_back({i, startPos[i]});
                    bestCand.goals.push_back({i, gpos[i]});
                }
                bestCand.opt = opt;
                bestCand.wraps = wc;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|R:";
            for (int r : bestCand.wrapRows) sig += to_string(r) + ",";
            sig += "|C:";
            for (int c : bestCand.wrapCols) sig += to_string(c) + ",";
            sig += "|";
            for (auto [c, p] : bestCand.pawns) sig += to_string(p) + ",";
            if (seenSigs.insert(sig).second) pool.push_back(bestCand);
        }
    }

    map<int, vector<WarpLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const WarpLevel& a, const WarpLevel& b) {
            return a.quality > b.quality;
        });
    }
    vector<WarpLevel> selected;
    selected.reserve(targetCount);
    size_t round = 0;
    while ((int)selected.size() < targetCount) {
        bool added = false;
        for (auto& [k, vec] : byOpt) {
            if (round < vec.size() && (int)selected.size() < targetCount) {
                selected.push_back(vec[round]);
                added = true;
            }
        }
        if (!added) break;
        round++;
    }
    sort(selected.begin(), selected.end(), [](const WarpLevel& a, const WarpLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    int uniq = 0;
    for (const auto& lv : selected) if (lv.optPaths == 1) uniq++;
    cout << "[Warp] " << label << ": got " << selected.size() << "/" << targetCount
         << " (opt " << (selected.empty() ? 0 : selected.front().opt) << ".."
         << (selected.empty() ? 0 : selected.back().opt) << ", unique=" << uniq << ")\n";
    return selected;
}

static void writeWarpBookJson(
    ostream& out,
    int id,
    const string& name,
    const string& subtitle,
    const string& mode,
    const string& biome,
    const vector<string>& alsoIn,
    const vector<WarpLevel>& levels
) {
    out << "    {\n";
    out << "      \"id\": " << id << ",\n";
    out << "      \"name\": \"" << name << "\",\n";
    out << "      \"subtitle\": \"" << subtitle << "\",\n";
    out << "      \"mode\": \"" << mode << "\",\n";
    out << "      \"biome\": \"" << biome << "\",\n";
    if (!alsoIn.empty()) {
        out << "      \"alsoIn\": [";
        for (size_t i = 0; i < alsoIn.size(); i++) {
            if (i) out << ", ";
            out << "\"" << alsoIn[i] << "\"";
        }
        out << "],\n";
    }
    out << "      \"levels\": [\n";
    for (size_t i = 0; i < levels.size(); i++) {
        const auto& lv = levels[i];
        out << "        {\"id\":" << (i + 1)
            << ",\"size\":" << lv.size
            << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\""
            << ",\"walls\":[";
        for (size_t j = 0; j < lv.walls.size(); j++) { if (j) out << ","; out << lv.walls[j]; }
        out << "]";
        if (!lv.wrapRows.empty()) {
            out << ",\"wrapRows\":[";
            for (size_t j = 0; j < lv.wrapRows.size(); j++) { if (j) out << ","; out << lv.wrapRows[j]; }
            out << "]";
        }
        if (!lv.wrapCols.empty()) {
            out << ",\"wrapCols\":[";
            for (size_t j = 0; j < lv.wrapCols.size(); j++) { if (j) out << ","; out << lv.wrapCols[j]; }
            out << "]";
        }
        out << ",\"pawns\":[";
        for (size_t j = 0; j < lv.pawns.size(); j++) {
            if (j) out << ",";
            out << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]";
        }
        out << "],\"goals\":[";
        for (size_t j = 0; j < lv.goals.size(); j++) {
            if (j) out << ",";
            out << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]";
        }
        out << "]}" << (i + 1 < levels.size() ? "," : "") << "\n";
    }
    out << "      ]\n";
    out << "    }";
}

int main() {
    auto t0 = chrono::steady_clock::now();

    auto warp4 = generateWarpBook("4x4 Warp Lanes", 4, 3, false, 1, 3, 5, 11, 100, 6000, 50202);
    auto warp5 = generateWarpBook("5x5 Warp Lanes", 5, 4, false, 2, 5, 6, 13, 100, 8000, 50303);
    auto warpIce = generateWarpBook("5x5 Warp Ice", 5, 4, true, 3, 6, 5, 12, 100, 10000, 50404);

    {
        ofstream f("/tmp/space_warp_books.json");
        f << "{\n  \"books\": [\n";
        writeWarpBookJson(f, 502, "4×4 · Warp Lanes", "3 colors · wraparound tunnels", "classic", "space", {}, warp4);
        f << ",\n";
        writeWarpBookJson(f, 503, "5×5 · Warp Lanes", "4 colors · wraparound tunnels", "classic", "space", {}, warp5);
        f << "\n  ]\n}\n";
    }
    {
        ofstream f("/tmp/ice_warp_book.json");
        f << "{\n  \"books\": [\n";
        writeWarpBookJson(f, 504, "5×5 · Warp Ice", "4 colors · slide through tunnels", "ice", "ice", {"space"}, warpIce);
        f << "\n  ]\n}\n";
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    cout << "Done in " << fixed << setprecision(2) << (ms / 1000.0) << "s\n";
    return 0;
}
